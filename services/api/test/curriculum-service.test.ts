import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import postgres from "postgres";
import type { CurriculumProposal, ProvenanceReference } from "@ipa/contracts";
import type { Db } from "../src/db/client.js";
import {
  auditEvents,
  curriculumCorrections,
  curriculumIssues,
  curriculumSourceLinks,
  curriculumVersions,
  modules,
  sourceDocumentVersions,
  subjects,
} from "../src/db/schema.js";
import type { SessionClaims } from "../src/http/session.js";
import {
  approveCurriculumVersion,
  createCurriculumDraft,
  createSourceDocument,
  CurriculumApprovalBlockedError,
  CurriculumApprovalStaleError,
  getCurriculumProposal,
  getCurriculumVersion,
  listCurriculumIssues,
  listSourceDocuments,
  recordCurriculumCorrection,
  replaceSourceDocument,
  resolveCurriculumIssue,
} from "../src/services/curriculum-service.js";
import {
  storeSourceReplacement,
  storeUploadedSource,
} from "../src/services/source-upload-service.js";
import { createTestDb, createTestUser } from "./fixtures.js";
import { TEST_DATABASE_URL } from "./test-env.js";

let db: Db;
let closeDb: () => Promise<void>;
let formateur: SessionClaims;
let subjectId: string;
let documentId: string;
let documentVersionId: string;

const SHA256 = "a".repeat(64);
const PDF = Buffer.from("%PDF-1.4\n% contenu\n%%EOF\n", "utf8");

function reference(
  location: string,
  docId = documentId,
  docVersionId = documentVersionId,
): ProvenanceReference {
  return { documentId: docId, documentVersionId: docVersionId, location };
}

function referencedText(value: string, docId = documentId, docVersionId = documentVersionId) {
  return { value, references: [reference("page 4", docId, docVersionId)] };
}

function referencedHours(value: number, docId = documentId, docVersionId = documentVersionId) {
  return { value, references: [reference("page 12", docId, docVersionId)] };
}

function validProposal(
  targetSubjectId = subjectId,
  docId = documentId,
  docVersionId = documentVersionId,
): CurriculumProposal {
  return {
    subjectId: targetSubjectId,
    modules: [
      {
        code: referencedText("M1", docId, docVersionId),
        title: referencedText("Maintenance informatique", docId, docVersionId),
        plannedHours: referencedHours(100, docId, docVersionId),
      },
    ],
    sequences: [
      {
        code: referencedText("S1", docId, docVersionId),
        moduleCode: referencedText("M1", docId, docVersionId),
        title: referencedText("Séquence 1", docId, docVersionId),
        plannedHours: referencedHours(100, docId, docVersionId),
        objectives: [referencedText("Diagnostiquer un poste", docId, docVersionId)],
        competencyCodes: [referencedText("C01", docId, docVersionId)],
        seances: [],
      },
    ],
    competencies: [
      {
        code: referencedText("C01", docId, docVersionId),
        description: referencedText("Diagnostiquer un poste", docId, docVersionId),
        origin: "official",
      },
    ],
    evaluationCriteria: [],
    conflicts: [],
    approvedTotalsHours: referencedHours(100, docId, docVersionId),
  };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function createIsolatedSubject(ownerId = formateur.sub, plannedHours = 100) {
  const suffix = randomUUID().slice(0, 8);
  const inserted = await db
    .insert(subjects)
    .values({
      code: `ISO-${suffix.toUpperCase()}`,
      name: `Matière ${suffix}`,
      targetAudience: "Apprenants en maintenance",
      plannedHours,
      createdBy: ownerId,
    })
    .returning({ id: subjects.id });
  const subject = inserted[0];
  if (!subject) throw new Error("fixture: matière manquante");
  const doc = await createSourceDocument(db, {
    subjectId: subject.id,
    category: "pdm",
    title: "PDM.pdf",
    originalFilename: "PDM.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1024,
    sha256: SHA256,
    storageKey: `sources/${randomUUID()}.pdf`,
    uploadedBy: ownerId,
  });
  return {
    subjectId: subject.id,
    document: doc,
    proposal: validProposal(subject.id, doc.id, doc.versionId),
  };
}

beforeAll(async () => {
  const testDb = createTestDb();
  db = testDb.db;
  closeDb = testDb.close;
  formateur = await createTestUser(db, {
    name: "Formateur Curriculum",
    username: `formateur-curriculum-service-${randomUUID().slice(0, 6)}`,
    password: "password-formateur-curriculum",
    role: "formateur",
  });
  const inserted = await db
    .insert(subjects)
    .values({
      code: `CURRICULUM-SVC-${randomUUID().slice(0, 6).toUpperCase()}`,
      name: "Maintenance informatique",
      targetAudience: "Apprenants en maintenance",
      plannedHours: 100,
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
      actorId: formateur.sub,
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
    proposal.approvedTotalsHours = referencedHours(120);
    const draft = await createCurriculumDraft(db, { proposal, actorId: formateur.sub });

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
    const draft = await createCurriculumDraft(db, { proposal, actorId: formateur.sub });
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

  it("applique une correction au snapshot et aux lignes normalisées puis revalide", async () => {
    const proposal = validProposal();
    const sequence = proposal.sequences[0];
    if (!sequence) throw new Error("fixture: séquence manquante");
    sequence.plannedHours.value = 90;
    const draft = await createCurriculumDraft(db, { proposal, actorId: formateur.sub });
    expect(
      (await listCurriculumIssues(db, draft.id)).some(
        (issue) => issue.code === "module_hours_mismatch",
      ),
    ).toBe(true);

    await recordCurriculumCorrection(db, {
      versionId: draft.id,
      fieldPath: "modules[0].plannedHours",
      value: 90,
      decidedBy: formateur.sub,
    });

    const snapshot = await getCurriculumProposal(db, draft.id);
    expect(snapshot?.modules[0]?.plannedHours.value).toBe(90);
    const normalized = await db
      .select()
      .from(modules)
      .where(eq(modules.curriculumVersionId, draft.id));
    expect(normalized[0]?.plannedHours).toBe(90);
    const issues = await listCurriculumIssues(db, draft.id);
    expect(issues.some((issue) => issue.code === "module_hours_mismatch")).toBe(false);
    const audit = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.action, "curriculum_correction_recorded"),
          eq(auditEvents.targetId, draft.id),
        ),
      );
    expect(audit).toHaveLength(1);
  });

  it("ne persiste rien partiellement quand la correction est invalide", async () => {
    const proposal = validProposal();
    const draft = await createCurriculumDraft(db, { proposal, actorId: formateur.sub });
    const beforeCorrections = await db
      .select()
      .from(curriculumCorrections)
      .where(eq(curriculumCorrections.curriculumVersionId, draft.id));
    const beforeSnapshot = await getCurriculumProposal(db, draft.id);

    await expect(
      recordCurriculumCorrection(db, {
        versionId: draft.id,
        fieldPath: "modules[99].plannedHours",
        value: 10,
        decidedBy: formateur.sub,
      }),
    ).rejects.toThrow(/Chemin de correction invalide/);

    expect(
      await db
        .select()
        .from(curriculumCorrections)
        .where(eq(curriculumCorrections.curriculumVersionId, draft.id)),
    ).toHaveLength(beforeCorrections.length);
    expect(await getCurriculumProposal(db, draft.id)).toEqual(beforeSnapshot);
  });

  it("ne lève pas un blocage déterministe par une résolution textuelle", async () => {
    const proposal = validProposal();
    proposal.approvedTotalsHours = referencedHours(120);
    const draft = await createCurriculumDraft(db, { proposal, actorId: formateur.sub });
    const issues = await listCurriculumIssues(db, draft.id);
    const mismatch = issues.find((issue) => issue.code === "total_hours_mismatch");
    if (!mismatch) throw new Error("blocage attendu");

    await resolveCurriculumIssue(db, {
      issueId: mismatch.id,
      decision: "Validé oralement",
      decidedBy: formateur.sub,
    });

    await expect(
      approveCurriculumVersion(db, { versionId: draft.id, actorId: formateur.sub }),
    ).rejects.toBeInstanceOf(CurriculumApprovalBlockedError);
  });

  it("refuse l'approbation quand la validation est manquante", async () => {
    const draft = await createCurriculumDraft(db, {
      proposal: validProposal(),
      actorId: formateur.sub,
    });
    await db
      .update(curriculumVersions)
      .set({ validatedRevisionId: null })
      .where(eq(curriculumVersions.id, draft.id));

    await expect(
      approveCurriculumVersion(db, { versionId: draft.id, actorId: formateur.sub }),
    ).rejects.toBeInstanceOf(CurriculumApprovalStaleError);
  });

  it("refuse l'approbation quand les signalements appartiennent à une autre révision", async () => {
    const proposal = validProposal();
    proposal.approvedTotalsHours = referencedHours(120);
    const draft = await createCurriculumDraft(db, { proposal, actorId: formateur.sub });
    await db
      .update(curriculumIssues)
      .set({ revisionId: randomUUID() })
      .where(eq(curriculumIssues.curriculumVersionId, draft.id));

    await expect(
      approveCurriculumVersion(db, { versionId: draft.id, actorId: formateur.sub }),
    ).rejects.toBeInstanceOf(CurriculumApprovalStaleError);
  });

  it("recalcule les règles deterministes après une modification directe du snapshot", async () => {
    const draft = await createCurriculumDraft(db, {
      proposal: validProposal(),
      actorId: formateur.sub,
    });
    const snapshot = await getCurriculumProposal(db, draft.id);
    if (!snapshot) throw new Error("snapshot manquant");
    const module = snapshot.modules[0];
    if (!module) throw new Error("module manquant");
    module.plannedHours.value = 50;
    await db
      .update(curriculumVersions)
      .set({ proposalJson: snapshot })
      .where(eq(curriculumVersions.id, draft.id));

    await expect(
      approveCurriculumVersion(db, { versionId: draft.id, actorId: formateur.sub }),
    ).rejects.toBeInstanceOf(CurriculumApprovalBlockedError);
  });

  it("invalide la validation lors du remplacement d'une source sans écraser sourceSetHash", async () => {
    const proposal = validProposal();
    const draft = await createCurriculumDraft(db, { proposal, actorId: formateur.sub });
    await recordCurriculumCorrection(db, {
      versionId: draft.id,
      fieldPath: "modules[0].plannedHours",
      value: 100,
      decidedBy: formateur.sub,
    });
    const beforeReplacement = await getCurriculumVersion(db, draft.id);
    await replaceSourceDocument(db, {
      documentId,
      category: "pdm",
      originalFilename: "PDM-v2.pdf",
      storageKey: `sources/${randomUUID()}.pdf`,
      mimeType: "application/pdf",
      sizeBytes: 512,
      sha256: "b".repeat(64),
      requestedBy: formateur.sub,
    });
    const afterReplacement = await getCurriculumVersion(db, draft.id);
    expect(afterReplacement?.sourceSetHash).toBe(beforeReplacement?.sourceSetHash);
    expect(afterReplacement?.staleRevision).toBe(true);
    expect(afterReplacement?.validatedRevisionId).toBeNull();
    expect(afterReplacement?.revisionId).not.toBe(beforeReplacement?.revisionId);

    const oldVersions = await db
      .select()
      .from(sourceDocumentVersions)
      .where(eq(sourceDocumentVersions.documentId, documentId));
    expect(oldVersions.map((v) => v.versionNumber).sort()).toEqual([1, 2]);
    expect(oldVersions.find((v) => v.versionNumber === 1)?.sha256).toBe(SHA256);

    await expect(
      approveCurriculumVersion(db, { versionId: draft.id, actorId: formateur.sub }),
    ).rejects.toBeInstanceOf(CurriculumApprovalStaleError);
  });

  it("journalise la création du brouillon et le rejet d'approbation avec le contexte complet", async () => {
    const draft = await createCurriculumDraft(db, {
      proposal: validProposal(),
      actorId: formateur.sub,
    });
    const created = await db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.action, "curriculum_draft_created"), eq(auditEvents.targetId, draft.id)),
      );
    expect(created).toHaveLength(1);
    expect(created[0]?.actorId).toBe(formateur.sub);

    const invalid = validProposal();
    invalid.approvedTotalsHours = referencedHours(120);
    invalid.modules[0]!.code.references = [];
    const blocked = await createCurriculumDraft(db, { proposal: invalid, actorId: formateur.sub });
    let caught: unknown;
    try {
      await approveCurriculumVersion(db, { versionId: blocked.id, actorId: formateur.sub });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(CurriculumApprovalBlockedError);
    const blockedErr = caught as CurriculumApprovalBlockedError;
    expect(blockedErr.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(["total_hours_mismatch", "missing_reference"]),
    );

    const rejected = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.action, "curriculum_approval_rejected"),
          eq(auditEvents.targetId, blocked.id),
        ),
      );
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.metadata).toMatchObject({
      subjectId,
      versionNumber: blocked.versionNumber,
      staleRevision: false,
      rejectionCategory: "blocking_issues",
      issues: expect.arrayContaining(["total_hours_mismatch", "missing_reference"]),
      issueDetails: expect.arrayContaining([
        { code: "total_hours_mismatch", fieldPath: "approvedTotalsHours" },
        { code: "missing_reference", fieldPath: "modules[0].code" },
      ]),
    });
    expect((rejected[0]?.metadata as { revisionId?: string }).revisionId).toBeTruthy();
    expect((rejected[0]?.metadata as { sourceSetHash?: string }).sourceSetHash).toBeTruthy();
  });

  it("refuse l'accès à une matière appartenant à un autre formateur", async () => {
    const other = await createTestUser(db, {
      name: "Autre Formateur",
      username: `autre-formateur-${randomUUID().slice(0, 8)}`,
      password: "password-autre-formateur",
      role: "formateur",
    });
    const inserted = await db
      .insert(subjects)
      .values({
        code: `OTHER-${randomUUID().slice(0, 8).toUpperCase()}`,
        name: "Autre matière",
        targetAudience: "Apprenants",
        plannedHours: 100,
        createdBy: other.sub,
      })
      .returning({ id: subjects.id });
    const otherSubject = inserted[0];
    if (!otherSubject) throw new Error("fixture: matière manquante");

    await expect(
      createSourceDocument(db, {
        subjectId: otherSubject.id,
        category: "pdm",
        title: "PDM",
        originalFilename: "PDM.pdf",
        mimeType: "application/pdf",
        sizeBytes: 100,
        sha256: SHA256,
        storageKey: "sources/other.pdf",
        uploadedBy: formateur.sub,
      }),
    ).rejects.toMatchObject({ status: 403 });

    const proposal = validProposal();
    proposal.subjectId = otherSubject.id;
    await expect(
      createCurriculumDraft(db, { proposal, actorId: formateur.sub }),
    ).rejects.toMatchObject({ status: 403 });

    const draft = await createCurriculumDraft(db, { proposal, actorId: other.sub });
    await expect(
      approveCurriculumVersion(db, { versionId: draft.id, actorId: formateur.sub }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("invalide les brouillons lors d'un nouveau téléversement et rejette un sourceSetHash incohérent ou vide", async () => {
    const iso = await createIsolatedSubject();
    const draftAfterUpload = await createCurriculumDraft(db, {
      proposal: iso.proposal,
      actorId: formateur.sub,
    });
    await recordCurriculumCorrection(db, {
      versionId: draftAfterUpload.id,
      fieldPath: "modules[0].title",
      value: "Titre corrigé",
      decidedBy: formateur.sub,
    });

    await createSourceDocument(db, {
      subjectId: iso.subjectId,
      category: "guide_pedagogique",
      title: "Guide.pdf",
      originalFilename: "Guide.pdf",
      mimeType: "application/pdf",
      sizeBytes: 512,
      sha256: "c".repeat(64),
      storageKey: `sources/${randomUUID()}.pdf`,
      uploadedBy: formateur.sub,
    });

    const staleDraft = await getCurriculumVersion(db, draftAfterUpload.id);
    expect(staleDraft?.staleRevision).toBe(true);
    expect(staleDraft?.validatedRevisionId).toBeNull();
    await expect(
      approveCurriculumVersion(db, { versionId: draftAfterUpload.id, actorId: formateur.sub }),
    ).rejects.toBeInstanceOf(CurriculumApprovalStaleError);

    const mismatched = await createCurriculumDraft(db, {
      proposal: iso.proposal,
      sourceSetHash: "0".repeat(64),
      actorId: formateur.sub,
    });
    expect((await getCurriculumVersion(db, mismatched.id))?.staleRevision).toBe(true);
    await expect(
      approveCurriculumVersion(db, { versionId: mismatched.id, actorId: formateur.sub }),
    ).rejects.toBeInstanceOf(CurriculumApprovalStaleError);

    const emptyHash = await createCurriculumDraft(db, {
      proposal: iso.proposal,
      sourceSetHash: "",
      actorId: formateur.sub,
    });
    await expect(
      approveCurriculumVersion(db, { versionId: emptyHash.id, actorId: formateur.sub }),
    ).rejects.toBeInstanceOf(CurriculumApprovalStaleError);
  });

  it("empêche toute modification ou résolution sur une version approuvée, remplacée ou obsolète", async () => {
    const iso = await createIsolatedSubject();
    const proposalWithConflict = structuredClone(iso.proposal);
    proposalWithConflict.conflicts.push({
      fieldPath: "modules[0].plannedHours",
      values: [
        { value: "100", reference: reference("page 12", iso.document.id, iso.document.versionId) },
        { value: "120", reference: reference("page 8", iso.document.id, iso.document.versionId) },
      ],
    });
    const draft = await createCurriculumDraft(db, {
      proposal: proposalWithConflict,
      actorId: formateur.sub,
    });
    const conflictIssue = (await listCurriculumIssues(db, draft.id)).find(
      (i) => i.code === "unresolved_conflict",
    )!;
    await resolveCurriculumIssue(db, {
      issueId: conflictIssue.id,
      decision: "PDM retenu",
      decidedBy: formateur.sub,
    });
    await approveCurriculumVersion(db, { versionId: draft.id, actorId: formateur.sub });

    await expect(
      recordCurriculumCorrection(db, {
        versionId: draft.id,
        fieldPath: "modules[0].title",
        value: "Modification interdite",
        decidedBy: formateur.sub,
      }),
    ).rejects.toMatchObject({ status: 409 });

    await expect(
      resolveCurriculumIssue(db, {
        issueId: conflictIssue.id,
        decision: "Nouvelle résolution interdite",
        decidedBy: formateur.sub,
      }),
    ).rejects.toMatchObject({ status: 409 });

    const supersededDraft = await createCurriculumDraft(db, {
      proposal: proposalWithConflict,
      actorId: formateur.sub,
    });
    const supIssue = (await listCurriculumIssues(db, supersededDraft.id)).find(
      (i) => i.code === "unresolved_conflict",
    )!;
    await db
      .update(curriculumVersions)
      .set({ status: "superseded" })
      .where(eq(curriculumVersions.id, supersededDraft.id));

    await expect(
      approveCurriculumVersion(db, { versionId: supersededDraft.id, actorId: formateur.sub }),
    ).rejects.toBeInstanceOf(CurriculumApprovalStaleError);
    await expect(
      recordCurriculumCorrection(db, {
        versionId: supersededDraft.id,
        fieldPath: "modules[0].title",
        value: "Interdit",
        decidedBy: formateur.sub,
      }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      resolveCurriculumIssue(db, {
        issueId: supIssue.id,
        decision: "Interdit",
        decidedBy: formateur.sub,
      }),
    ).rejects.toMatchObject({ status: 409 });

    const staleDraft = await createCurriculumDraft(db, {
      proposal: proposalWithConflict,
      actorId: formateur.sub,
    });
    const staleIssue = (await listCurriculumIssues(db, staleDraft.id)).find(
      (i) => i.code === "unresolved_conflict",
    )!;
    await replaceSourceDocument(db, {
      documentId: iso.document.id,
      category: "pdm",
      originalFilename: "PDM-v2.pdf",
      storageKey: `sources/${randomUUID()}.pdf`,
      mimeType: "application/pdf",
      sizeBytes: 512,
      sha256: "d".repeat(64),
      requestedBy: formateur.sub,
    });

    await expect(
      recordCurriculumCorrection(db, {
        versionId: staleDraft.id,
        fieldPath: "modules[0].title",
        value: "Interdit sur obsolète",
        decidedBy: formateur.sub,
      }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      resolveCurriculumIssue(db, {
        issueId: staleIssue.id,
        decision: "Interdit sur obsolète",
        decidedBy: formateur.sub,
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("rejette les chemins de correction non autorisés et les valeurs invalides sans modifier la base", async () => {
    const iso = await createIsolatedSubject();
    const draft = await createCurriculumDraft(db, {
      proposal: iso.proposal,
      actorId: formateur.sub,
    });
    const snapshotBefore = await getCurriculumProposal(db, draft.id);

    for (const forbiddenPath of [
      "__proto__.polluted",
      "constructor.prototype.polluted",
      "subjectId",
      "competencies[0].origin",
      "modules[0].code.references",
    ]) {
      await expect(
        recordCurriculumCorrection(db, {
          versionId: draft.id,
          fieldPath: forbiddenPath,
          value: "x",
          decidedBy: formateur.sub,
        }),
      ).rejects.toMatchObject({ status: 400 });
    }

    await expect(
      recordCurriculumCorrection(db, {
        versionId: draft.id,
        fieldPath: "modules[0].plannedHours",
        value: -10,
        decidedBy: formateur.sub,
      }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      recordCurriculumCorrection(db, {
        versionId: draft.id,
        fieldPath: "modules[0].title",
        value: "",
        decidedBy: formateur.sub,
      }),
    ).rejects.toMatchObject({ status: 400 });

    expect(await getCurriculumProposal(db, draft.id)).toEqual(snapshotBefore);
    expect(
      await db
        .select()
        .from(curriculumCorrections)
        .where(eq(curriculumCorrections.curriculumVersionId, draft.id)),
    ).toHaveLength(0);
  });

  it("approuve un curriculum avec une compétence définie par le formateur sans dupliquer l'avertissement", async () => {
    const iso = await createIsolatedSubject();
    const proposal = structuredClone(iso.proposal);
    proposal.competencies[0]!.origin = "instructor_defined";
    const draft = await createCurriculumDraft(db, { proposal, actorId: formateur.sub });

    await recordCurriculumCorrection(db, {
      versionId: draft.id,
      fieldPath: "modules[0].title",
      value: "Maintenance avancée",
      decidedBy: formateur.sub,
    });
    await recordCurriculumCorrection(db, {
      versionId: draft.id,
      fieldPath: "modules[0].title",
      value: "Maintenance informatique v2",
      decidedBy: formateur.sub,
    });

    const issues = await listCurriculumIssues(db, draft.id);
    const warnings = issues.filter((issue) => issue.code === "instructor_defined_code");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.severity).toBe("warning");

    const approved = await approveCurriculumVersion(db, {
      versionId: draft.id,
      actorId: formateur.sub,
    });
    expect(approved.status).toBe("approved");
  });

  it("gère en toute sécurité un snapshot historique vide '{}' et des signalements scannés legacy", async () => {
    const iso = await createIsolatedSubject();
    const draft = await createCurriculumDraft(db, {
      proposal: iso.proposal,
      actorId: formateur.sub,
    });
    await db
      .update(curriculumVersions)
      .set({ proposalJson: {} })
      .where(eq(curriculumVersions.id, draft.id));

    await expect(
      approveCurriculumVersion(db, { versionId: draft.id, actorId: formateur.sub }),
    ).rejects.toBeInstanceOf(CurriculumApprovalStaleError);
    await expect(getCurriculumProposal(db, draft.id)).rejects.toMatchObject({ status: 409 });

    const scannedDraft = await createCurriculumDraft(db, {
      proposal: iso.proposal,
      actorId: formateur.sub,
    });
    const version = (await getCurriculumVersion(db, scannedDraft.id))!;
    await db.insert(curriculumIssues).values({
      curriculumVersionId: scannedDraft.id,
      revisionId: version.revisionId,
      code: "empty_or_scanned_page",
      severity: "warning",
      fieldPath: "PDM.pdf:page 2",
      message: "Page scannée",
      references: [reference("page 2", iso.document.id, iso.document.versionId)],
    });

    await expect(
      approveCurriculumVersion(db, { versionId: scannedDraft.id, actorId: formateur.sub }),
    ).rejects.toBeInstanceOf(CurriculumApprovalBlockedError);
  });

  it("vérifie les migrations 0005 et 0006 sur un schéma isolé", async () => {
    const m0005 = await readFile(
      path.resolve(process.cwd(), "../../database/migrations/0005_curriculum_review_integrity.sql"),
      "utf8",
    );
    const m0006 = await readFile(
      path.resolve(
        process.cwd(),
        "../../database/migrations/0006_curriculum_revision_integrity.sql",
      ),
      "utf8",
    );

    const client = postgres(TEST_DATABASE_URL, { max: 1 });
    const schemaName = `mig_test_${randomUUID().slice(0, 8)}`;
    try {
      await client.begin(async (tx) => {
        await tx.unsafe(`CREATE SCHEMA ${schemaName}`);
        await tx.unsafe(`SET LOCAL search_path TO ${schemaName}`);
        await tx.unsafe(`
          CREATE TABLE source_documents (id uuid PRIMARY KEY, sha256 text NOT NULL);
          CREATE TABLE source_document_versions (id uuid PRIMARY KEY, document_id uuid NOT NULL, version_number integer NOT NULL);
          CREATE TABLE curriculum_versions (id uuid PRIMARY KEY, status text NOT NULL);
          CREATE TABLE curriculum_source_links (id uuid PRIMARY KEY);
          CREATE TABLE curriculum_corrections (id uuid PRIMARY KEY);
          CREATE TABLE curriculum_issues (id uuid PRIMARY KEY, curriculum_version_id uuid NOT NULL);
        `);

        const singleDocId = randomUUID();
        const multiDocId = randomUUID();
        const draftVersionId = randomUUID();
        const approvedVersionId = randomUUID();
        const issueId = randomUUID();

        await tx`INSERT INTO source_documents (id, sha256) VALUES (${singleDocId}, ${"1".repeat(64)}), (${multiDocId}, ${"2".repeat(64)})`;
        await tx`INSERT INTO source_document_versions (id, document_id, version_number) VALUES (${randomUUID()}, ${singleDocId}, 1), (${randomUUID()}, ${multiDocId}, 1), (${randomUUID()}, ${multiDocId}, 2)`;
        await tx`INSERT INTO curriculum_versions (id, status) VALUES (${draftVersionId}, 'draft'), (${approvedVersionId}, 'approved')`;
        await tx`INSERT INTO curriculum_issues (id, curriculum_version_id) VALUES (${issueId}, ${draftVersionId})`;

        await tx.unsafe(m0005);
        await tx.unsafe(m0006);

        const singleRows =
          await tx`SELECT sha256 FROM source_document_versions WHERE document_id = ${singleDocId}`;
        expect(singleRows[0]?.sha256).toBe("1".repeat(64));
        const multiRows =
          await tx`SELECT sha256 FROM source_document_versions WHERE document_id = ${multiDocId}`;
        expect(multiRows.every((r) => r.sha256 === null)).toBe(true);

        const cvRows =
          await tx`SELECT id, status, revision_id, validated_revision_id, stale_revision FROM curriculum_versions`;
        const draftRow = cvRows.find((r) => r.id === draftVersionId);
        const approvedRow = cvRows.find((r) => r.id === approvedVersionId);
        expect(draftRow?.validated_revision_id).toBeNull();
        expect(draftRow?.stale_revision).toBe(true);
        expect(approvedRow?.validated_revision_id).toBe(approvedRow?.revision_id);
        expect(approvedRow?.stale_revision).toBe(false);

        const issueRows = await tx`SELECT revision_id FROM curriculum_issues WHERE id = ${issueId}`;
        expect(issueRows[0]?.revision_id).toBe(draftRow?.revision_id);
        await tx.unsafe(`DROP SCHEMA ${schemaName} CASCADE`);
      });
    } finally {
      await client.end();
    }
  });

  it("coordonne le stockage fichier avec la transaction DB et l'audit sur upload/remplacement", async () => {
    const tempRoot = await mkdtemp(path.join(tmpdir(), "ipa-upload-consistency-"));
    try {
      const other = await createTestUser(db, {
        name: "Autre Upload",
        username: `autre-upload-${randomUUID().slice(0, 8)}`,
        password: "password-autre-upload",
        role: "formateur",
      });
      await expect(
        storeUploadedSource(db, {
          subjectId,
          category: "pdm",
          originalFilename: "Interdit.pdf",
          mimeType: "application/pdf",
          buffer: PDF,
          extension: ".pdf",
          storageRoot: tempRoot,
          uploadedBy: other.sub,
        }),
      ).rejects.toMatchObject({ status: 403 });
      expect(await readdir(tempRoot)).toEqual([]);

      const iso = await createIsolatedSubject();
      await expect(
        storeSourceReplacement(db, {
          documentId: iso.document.id,
          category: "guide_pedagogique",
          originalFilename: "WrongCategory.pdf",
          mimeType: "application/pdf",
          buffer: PDF,
          extension: ".pdf",
          storageRoot: tempRoot,
          uploadedBy: formateur.sub,
        }),
      ).rejects.toMatchObject({ status: 400 });
      expect(await readdir(path.join(tempRoot, "sources"))).toEqual([]);
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  describe("concurrence entre connexions PostgreSQL distinctes", () => {
    it("empêche l'approbation concurrente avec un remplacement de source", async () => {
      const iso = await createIsolatedSubject();
      const draft = await createCurriculumDraft(db, {
        proposal: iso.proposal,
        actorId: formateur.sub,
      });

      const dbA = createTestDb();
      const dbB = createTestDb();
      try {
        const replaceLocked = deferred();
        const releaseReplace = deferred();

        const replacePromise = replaceSourceDocument(
          dbB.db,
          {
            documentId: iso.document.id,
            category: "pdm",
            originalFilename: "PDM-race.pdf",
            storageKey: `sources/${randomUUID()}.pdf`,
            mimeType: "application/pdf",
            sizeBytes: 512,
            sha256: "e".repeat(64),
            requestedBy: formateur.sub,
          },
          {
            afterLock: async () => {
              replaceLocked.resolve();
              await releaseReplace.promise;
            },
          },
        );

        await replaceLocked.promise;
        const approvePromise = approveCurriculumVersion(dbA.db, {
          versionId: draft.id,
          actorId: formateur.sub,
        });
        await new Promise((r) => setTimeout(r, 50));
        releaseReplace.resolve();

        await replacePromise;
        await expect(approvePromise).rejects.toBeInstanceOf(CurriculumApprovalStaleError);

        const finalVersion = await getCurriculumVersion(db, draft.id);
        expect(finalVersion?.status).toBe("draft");
        expect(finalVersion?.staleRevision).toBe(true);
      } finally {
        await Promise.all([dbA.close(), dbB.close()]);
      }
    });

    it("empêche l'approbation d'une version pendant qu'une correction cassante est enregistrée", async () => {
      const iso = await createIsolatedSubject();
      const draft = await createCurriculumDraft(db, {
        proposal: iso.proposal,
        actorId: formateur.sub,
      });

      const dbA = createTestDb();
      const dbB = createTestDb();
      try {
        const corrLocked = deferred();
        const releaseCorr = deferred();

        const corrPromise = recordCurriculumCorrection(
          dbB.db,
          {
            versionId: draft.id,
            fieldPath: "modules[0].plannedHours",
            value: 50,
            decidedBy: formateur.sub,
          },
          {
            afterLock: async () => {
              corrLocked.resolve();
              await releaseCorr.promise;
            },
          },
        );

        await corrLocked.promise;
        const approvePromise = approveCurriculumVersion(dbA.db, {
          versionId: draft.id,
          actorId: formateur.sub,
        });
        await new Promise((r) => setTimeout(r, 50));
        releaseCorr.resolve();

        await corrPromise;
        await expect(approvePromise).rejects.toBeInstanceOf(CurriculumApprovalBlockedError);
        expect((await getCurriculumVersion(db, draft.id))?.status).toBe("draft");
      } finally {
        await Promise.all([dbA.close(), dbB.close()]);
      }
    });

    it("produit exactement un événement curriculum_approved lors d'approbations concurrentes", async () => {
      const iso = await createIsolatedSubject();
      const draft = await createCurriculumDraft(db, {
        proposal: iso.proposal,
        actorId: formateur.sub,
      });

      const dbA = createTestDb();
      const dbB = createTestDb();
      try {
        const locked = deferred();
        const release = deferred();

        const first = approveCurriculumVersion(
          dbA.db,
          { versionId: draft.id, actorId: formateur.sub },
          {
            afterValidation: async () => {
              locked.resolve();
              await release.promise;
            },
          },
        );
        await locked.promise;
        const second = approveCurriculumVersion(dbB.db, {
          versionId: draft.id,
          actorId: formateur.sub,
        });
        await new Promise((r) => setTimeout(r, 50));
        release.resolve();

        const [res1, res2] = await Promise.all([first, second]);
        expect(res1.status).toBe("approved");
        expect(res2.status).toBe("approved");

        const events = await db
          .select()
          .from(auditEvents)
          .where(
            and(eq(auditEvents.targetId, draft.id), eq(auditEvents.action, "curriculum_approved")),
          );
        expect(events).toHaveLength(1);
      } finally {
        await Promise.all([dbA.close(), dbB.close()]);
      }
    });

    it("sérialise deux corrections concurrentes sans perte de mise à jour", async () => {
      const iso = await createIsolatedSubject();
      const draft = await createCurriculumDraft(db, {
        proposal: iso.proposal,
        actorId: formateur.sub,
      });

      const dbA = createTestDb();
      const dbB = createTestDb();
      try {
        const locked = deferred();
        const release = deferred();

        const corr1 = recordCurriculumCorrection(
          dbA.db,
          {
            versionId: draft.id,
            fieldPath: "modules[0].title",
            value: "Titre Module Concurrent",
            decidedBy: formateur.sub,
          },
          {
            afterLock: async () => {
              locked.resolve();
              await release.promise;
            },
          },
        );
        await locked.promise;
        const corr2 = recordCurriculumCorrection(dbB.db, {
          versionId: draft.id,
          fieldPath: "sequences[0].title",
          value: "Titre Séquence Concurrent",
          decidedBy: formateur.sub,
        });
        await new Promise((r) => setTimeout(r, 50));
        release.resolve();

        await Promise.all([corr1, corr2]);
        const finalSnapshot = await getCurriculumProposal(db, draft.id);
        expect(finalSnapshot?.modules[0]?.title.value).toBe("Titre Module Concurrent");
        expect(finalSnapshot?.sequences[0]?.title.value).toBe("Titre Séquence Concurrent");
      } finally {
        await Promise.all([dbA.close(), dbB.close()]);
      }
    });
  });

  describe("source de vérité de approvedTotalsHours (D-15)", () => {
    it("persiste la provenance de approvedTotalsHours dans curriculum_source_links et n'invente jamais de total depuis subjects.planned_hours", async () => {
      const isoWithOfficial = await createIsolatedSubject(formateur.sub, 100);
      const draftOfficial = await createCurriculumDraft(db, {
        proposal: isoWithOfficial.proposal,
        actorId: formateur.sub,
      });
      const links = await db
        .select()
        .from(curriculumSourceLinks)
        .where(
          and(
            eq(curriculumSourceLinks.curriculumVersionId, draftOfficial.id),
            eq(curriculumSourceLinks.fieldPath, "approvedTotalsHours"),
          ),
        );
      expect(links).toHaveLength(1);
      expect(links[0]?.documentVersionId).toBe(isoWithOfficial.document.versionId);

      const isoWithoutTotal = await createIsolatedSubject(formateur.sub, 300);
      const noTotalProposal = structuredClone(isoWithoutTotal.proposal);
      delete noTotalProposal.approvedTotalsHours;
      const draftNoTotal = await createCurriculumDraft(db, {
        proposal: noTotalProposal,
        actorId: formateur.sub,
      });
      const stored = await getCurriculumProposal(db, draftNoTotal.id);
      expect(stored?.approvedTotalsHours).toBeUndefined();
      expect(await listCurriculumIssues(db, draftNoTotal.id)).toEqual([]);
      const approved = await approveCurriculumVersion(db, {
        versionId: draftNoTotal.id,
        actorId: formateur.sub,
      });
      expect(approved.status).toBe("approved");

      await expect(
        recordCurriculumCorrection(db, {
          versionId: (
            await createCurriculumDraft(db, {
              proposal: noTotalProposal,
              actorId: formateur.sub,
            })
          ).id,
          fieldPath: "approvedTotalsHours",
          value: 300,
          decidedBy: formateur.sub,
        }),
      ).rejects.toMatchObject({ status: 400 });
    });

    it("signale sans bloquer un écart entre le total officiel et subjects.planned_hours sans le dupliquer", async () => {
      const iso = await createIsolatedSubject(formateur.sub, 300);
      const draft = await createCurriculumDraft(db, {
        proposal: iso.proposal,
        actorId: formateur.sub,
      });

      await recordCurriculumCorrection(db, {
        versionId: draft.id,
        fieldPath: "modules[0].title",
        value: "Maintenance revue",
        decidedBy: formateur.sub,
      });

      const issues = await listCurriculumIssues(db, draft.id);
      const discrepancies = issues.filter((issue) => issue.code === "subject_hours_discrepancy");
      expect(discrepancies).toHaveLength(1);
      expect(discrepancies[0]?.severity).toBe("warning");
      expect(discrepancies[0]?.fieldPath).toBe("approvedTotalsHours");

      const approved = await approveCurriculumVersion(db, {
        versionId: draft.id,
        actorId: formateur.sub,
      });
      expect(approved.status).toBe("approved");
    });

    it("bloque un conflit de totaux officiels, conserve la provenance officielle après arbitrage et vérifie total_hours_mismatch", async () => {
      const iso = await createIsolatedSubject(formateur.sub, 300);
      const guideDoc = await createSourceDocument(db, {
        subjectId: iso.subjectId,
        category: "guide_pedagogique",
        title: "Guide.pdf",
        originalFilename: "Guide.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1024,
        sha256: "f".repeat(64),
        storageKey: `sources/${randomUUID()}.pdf`,
        uploadedBy: formateur.sub,
      });

      const conflictProposal = structuredClone(iso.proposal);
      delete conflictProposal.approvedTotalsHours;
      conflictProposal.conflicts.push({
        fieldPath: "approvedTotalsHours",
        values: [
          {
            value: "300",
            reference: reference("page 1", iso.document.id, iso.document.versionId),
          },
          {
            value: "280",
            reference: reference("page 3", guideDoc.id, guideDoc.versionId),
          },
        ],
      });

      const draft = await createCurriculumDraft(db, {
        proposal: conflictProposal,
        actorId: formateur.sub,
      });
      await expect(
        approveCurriculumVersion(db, { versionId: draft.id, actorId: formateur.sub }),
      ).rejects.toBeInstanceOf(CurriculumApprovalBlockedError);

      const conflictIssue = (await listCurriculumIssues(db, draft.id)).find(
        (issue) =>
          issue.code === "unresolved_conflict" && issue.fieldPath === "approvedTotalsHours",
      )!;
      await resolveCurriculumIssue(db, {
        issueId: conflictIssue.id,
        decision: "Le PDM fait foi sur 300 h.",
        decidedBy: formateur.sub,
      });

      await recordCurriculumCorrection(db, {
        versionId: draft.id,
        fieldPath: "approvedTotalsHours",
        value: 300,
        decidedBy: formateur.sub,
      });

      const snapshotAfter = await getCurriculumProposal(db, draft.id);
      expect(snapshotAfter?.approvedTotalsHours).toEqual({
        value: 300,
        references: [reference("page 1", iso.document.id, iso.document.versionId)],
      });

      const issuesAfter = await listCurriculumIssues(db, draft.id);
      expect(
        issuesAfter.some(
          (issue) => issue.code === "total_hours_mismatch" && issue.severity === "blocking",
        ),
      ).toBe(true);
      await expect(
        approveCurriculumVersion(db, { versionId: draft.id, actorId: formateur.sub }),
      ).rejects.toBeInstanceOf(CurriculumApprovalBlockedError);

      await recordCurriculumCorrection(db, {
        versionId: draft.id,
        fieldPath: "modules[0].plannedHours",
        value: 300,
        decidedBy: formateur.sub,
      });
      await recordCurriculumCorrection(db, {
        versionId: draft.id,
        fieldPath: "sequences[0].plannedHours",
        value: 300,
        decidedBy: formateur.sub,
      });

      const approved = await approveCurriculumVersion(db, {
        versionId: draft.id,
        actorId: formateur.sub,
      });
      expect(approved.status).toBe("approved");
    });

    it("vérifie la migration 0007 (module_number, normalized_module_number, planned_hours nullable) sur un schéma isolé", async () => {
      const m0007 = await readFile(
        path.resolve(
          process.cwd(),
          "../../database/migrations/0007_curriculum_module_identity.sql",
        ),
        "utf8",
      );
      const client = postgres(TEST_DATABASE_URL, { max: 1 });
      const schemaName = `mig0007_${randomUUID().slice(0, 8)}`;
      try {
        await client.begin(async (tx) => {
          await tx.unsafe(`CREATE SCHEMA ${schemaName}`);
          await tx.unsafe(`SET LOCAL search_path TO ${schemaName}`);
          await tx.unsafe(`
            CREATE TABLE curriculum_versions (id uuid PRIMARY KEY);
            CREATE TABLE modules (
              id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
              curriculum_version_id uuid NOT NULL REFERENCES curriculum_versions (id),
              code text NOT NULL,
              title text NOT NULL,
              planned_hours double precision NOT NULL CHECK (planned_hours >= 0)
            );
            CREATE TABLE sequences (
              id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
              module_id uuid NOT NULL REFERENCES modules (id),
              code text NOT NULL,
              title text NOT NULL,
              planned_hours double precision NOT NULL CHECK (planned_hours >= 0)
            );
          `);
          const cvId = randomUUID();
          await tx`INSERT INTO curriculum_versions (id) VALUES (${cvId})`;
          await tx`INSERT INTO modules (curriculum_version_id, code, title, planned_hours) VALUES (${cvId}, 'M01', 'Existant', 30)`;

          await tx.unsafe(m0007);

          // Une nouvelle ligne peut stocker module_number et planned_hours NULL sans coercion à 0.
          const inserted = await tx`
            INSERT INTO modules (curriculum_version_id, module_number, normalized_module_number, code, title, planned_hours)
            VALUES (${cvId}, '15', '15', '15', 'Mini projet', NULL)
            RETURNING module_number, normalized_module_number, planned_hours
          `;
          expect(inserted[0]).toEqual({
            module_number: "15",
            normalized_module_number: "15",
            planned_hours: null,
          });
          const seqInserted = await tx`
            INSERT INTO sequences (module_id, code, title, planned_hours)
            SELECT id, 'S1', 'Sans durée', NULL FROM modules WHERE code = '15'
            RETURNING planned_hours
          `;
          expect(seqInserted[0]?.planned_hours).toBeNull();
          await tx.unsafe(`DROP SCHEMA ${schemaName} CASCADE`);
        });
      } finally {
        await client.end();
      }
    });
  });
});
