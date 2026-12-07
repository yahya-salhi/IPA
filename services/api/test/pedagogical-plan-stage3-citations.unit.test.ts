import { describe, expect, it } from "vitest";
import type { NdjsonPlanSourceCitation } from "@ipa/contracts";
import {
  verifyPedagogicalPlanCitations,
  type RetrievedChunkForVerification,
  type StructuredBaselineEntryForVerification,
} from "../src/domain/citation-verifier.js";

const SUBJECT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_SUBJECT_ID = "11111111-1111-4111-8111-222222222222";
const CURRICULUM_VERSION_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_CURRICULUM_VERSION_ID = "22222222-2222-4222-8222-333333333333";
const DOC_PDM_ID = "33333333-3333-4333-8333-333333333331";
const DOC_GP_ID = "33333333-3333-4333-8333-333333333332";
const DOC_GE_ID = "33333333-3333-4333-8333-333333333333";
const AMENDMENT_ID = "44444444-4444-4444-8444-444444444441";
const OUT_OF_SCOPE_AMENDMENT_ID = "44444444-4444-4444-8444-444444444442";
const CHUNK_PDM = "55555555-5555-4555-8555-555555555551";
const CHUNK_GP = "55555555-5555-4555-8555-555555555552";
const CHUNK_GE = "55555555-5555-4555-8555-555555555553";
const CHUNK_ENR = "55555555-5555-4555-8555-555555555554";
const CHUNK_OTHER_SUBJ = "55555555-5555-4555-8555-555555555555";
const CHUNK_UNSCOPED_ENR = "55555555-5555-4555-8555-555555555556";
const SHA = "b".repeat(64);

function buildFixtureMaps() {
  const retrievedChunks = new Map<string, RetrievedChunkForVerification>([
    [
      CHUNK_PDM,
      {
        chunkId: CHUNK_PDM,
        subjectId: SUBJECT_ID,
        origin: "official",
        documentVersionId: DOC_PDM_ID,
        documentCategory: "pdm",
        amendmentId: null,
        pageNumber: 3,
        section: "Module 17",
        location: "Page 3 — Module 17",
        contentSha256: SHA,
      },
    ],
    [
      CHUNK_GP,
      {
        chunkId: CHUNK_GP,
        subjectId: SUBJECT_ID,
        origin: "official",
        documentVersionId: DOC_GP_ID,
        documentCategory: "guide_pedagogique",
        amendmentId: null,
        pageNumber: 7,
        section: "Méthodes",
        location: "Page 7 — Méthodes",
        contentSha256: SHA,
      },
    ],
    [
      CHUNK_GE,
      {
        chunkId: CHUNK_GE,
        subjectId: SUBJECT_ID,
        origin: "official",
        documentVersionId: DOC_GE_ID,
        documentCategory: "guide_evaluation",
        amendmentId: null,
        pageNumber: 12,
        section: "Critères",
        location: "Page 12 — Critères",
        contentSha256: SHA,
      },
    ],
    [
      CHUNK_ENR,
      {
        chunkId: CHUNK_ENR,
        subjectId: SUBJECT_ID,
        origin: "instructor_defined",
        documentVersionId: null,
        documentCategory: null,
        amendmentId: AMENDMENT_ID,
        pageNumber: null,
        section: null,
        location: "Amendement Formateur v1",
        contentSha256: SHA,
      },
    ],
    [
      CHUNK_OTHER_SUBJ,
      {
        chunkId: CHUNK_OTHER_SUBJ,
        subjectId: OTHER_SUBJECT_ID,
        origin: "official",
        documentVersionId: DOC_PDM_ID,
        documentCategory: "pdm",
        amendmentId: null,
        pageNumber: 1,
        section: "Autre matière",
        location: "Page 1",
        contentSha256: SHA,
      },
    ],
    [
      CHUNK_UNSCOPED_ENR,
      {
        chunkId: CHUNK_UNSCOPED_ENR,
        subjectId: SUBJECT_ID,
        origin: "instructor_defined",
        documentVersionId: null,
        documentCategory: null,
        amendmentId: OUT_OF_SCOPE_AMENDMENT_ID,
        pageNumber: null,
        section: null,
        location: "Amendement hors séance",
        contentSha256: SHA,
      },
    ],
  ]);

  const structuredBaseline = new Map<string, StructuredBaselineEntryForVerification>([
    [
      "baseline:objective:0",
      {
        baselineRef: "baseline:objective:0",
        baselineKind: "objective",
        origin: "official",
        curriculumVersionId: CURRICULUM_VERSION_ID,
        entityId: "obj-0",
        officialText: "Diagnostiquer une panne matérielle.",
      },
    ],
    [
      "baseline:competency:C_ENR",
      {
        baselineRef: "baseline:competency:C_ENR",
        baselineKind: "competency",
        origin: "instructor_defined",
        curriculumVersionId: CURRICULUM_VERSION_ID,
        entityId: "comp-enr",
      },
    ],
    [
      "baseline:criterion:CE1",
      {
        baselineRef: "baseline:criterion:CE1",
        baselineKind: "criterion",
        origin: "official",
        curriculumVersionId: CURRICULUM_VERSION_ID,
        entityId: "crit-1",
        isApprovedEvaluationCriterion: true,
      },
    ],
    [
      "baseline:criterion:UNAPPROVED",
      {
        baselineRef: "baseline:criterion:UNAPPROVED",
        baselineKind: "criterion",
        origin: "official",
        curriculumVersionId: CURRICULUM_VERSION_ID,
        entityId: "crit-2",
        isApprovedEvaluationCriterion: false,
      },
    ],
    [
      "baseline:criterion:WRONG_VER",
      {
        baselineRef: "baseline:criterion:WRONG_VER",
        baselineKind: "criterion",
        origin: "official",
        curriculumVersionId: OTHER_CURRICULUM_VERSION_ID,
        entityId: "crit-3",
        isApprovedEvaluationCriterion: true,
      },
    ],
    [
      "baseline:criterion:INSTRUCTOR",
      {
        baselineRef: "baseline:criterion:INSTRUCTOR",
        baselineKind: "criterion",
        origin: "instructor_defined",
        curriculumVersionId: CURRICULUM_VERSION_ID,
        entityId: "crit-4",
        isApprovedEvaluationCriterion: true,
      },
    ],
  ]);

  return {
    retrievedChunks,
    structuredBaseline,
    scopedAmendmentIds: new Set([AMENDMENT_ID]),
  };
}

describe("verifyPedagogicalPlanCitations — Stage 3 Role-Typed Verifier (ADR-06 D1 & D2, C2 Conflict 1)", () => {
  it("handles empty source_references per ADR-06 Decision 1 without fabricating rejections", () => {
    const maps = buildFixtureMaps();
    const res = verifyPedagogicalPlanCitations({
      retryEpoch: 1,
      subjectId: SUBJECT_ID,
      curriculumVersionId: CURRICULUM_VERSION_ID,
      ...maps,
      proposedCitations: [],
    });
    expect(res.citationCoverage).toBe("none");
    expect(res.rejected).toEqual([]);
    expect(res.uniqueChunkSourcesToPersist).toEqual([]);
    expect(res.warnings.map((w) => w.code)).toEqual(["NO_MODEL_CITATIONS_PROVIDED"]);
  });

  it("accepts all valid 1-to-1 documentary-role citations and ignores target_section as a rejection gate", () => {
    const maps = buildFixtureMaps();
    const proposed: NdjsonPlanSourceCitation[] = [
      {
        citation_id: "cit-1",
        ref_kind: "retrieved_chunk",
        chunk_id: CHUNK_PDM,
        baseline_ref: null,
        claim_type: "official_requirement",
        target_section: "objectives",
        claim: "Exigence du Programme d'études.",
      },
      {
        citation_id: "cit-2",
        ref_kind: "retrieved_chunk",
        chunk_id: CHUNK_GP,
        baseline_ref: null,
        claim_type: "pedagogical_guidance",
        target_section: "safety", // intentionally non-methods section: target_section is NOT a Stage 3 rejection gate
        claim: "Recommandation du Guide Pédagogique sur la démonstration.",
      },
      {
        citation_id: "cit-3",
        ref_kind: "retrieved_chunk",
        chunk_id: CHUNK_GE,
        baseline_ref: null,
        claim_type: "evaluation_guidance",
        target_section: "assessment",
        claim: "Modalité du Guide d'Évaluation.",
      },
      {
        citation_id: "cit-4",
        ref_kind: "retrieved_chunk",
        chunk_id: CHUNK_ENR,
        baseline_ref: null,
        claim_type: "instructor_enrichment",
        target_section: "resources",
        claim: "Adaptation atelier locale du Formateur.",
      },
      {
        citation_id: "cit-5",
        ref_kind: "structured_baseline",
        chunk_id: null,
        baseline_ref: "baseline:objective:0",
        claim_type: "official_requirement",
        target_section: "objectives",
        claim: "Objectif officiel du référentiel structuré.",
      },
      {
        citation_id: "cit-6",
        ref_kind: "structured_baseline",
        chunk_id: null,
        baseline_ref: "baseline:criterion:CE1",
        claim_type: "evaluation_guidance",
        target_section: "assessment",
        claim: "Critère officiel approuvé CE1.",
      },
    ];

    const res = verifyPedagogicalPlanCitations({
      retryEpoch: 1,
      subjectId: SUBJECT_ID,
      curriculumVersionId: CURRICULUM_VERSION_ID,
      ...maps,
      proposedCitations: proposed,
    });

    expect(res.citationCoverage).toBe("cited");
    expect(res.rejected).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.verifiedChunkCitations).toHaveLength(4);
    expect(res.uniqueChunkSourcesToPersist).toHaveLength(4);
    expect(res.verifiedBaselineCitations).toHaveLength(2);
  });

  it("enforces OFFICIAL_CLAIM_REQUIRES_OFFICIAL_ORIGIN precedence over DOCUMENT_CATEGORY_ROLE_MISMATCH", () => {
    const maps = buildFixtureMaps();
    const proposed: NdjsonPlanSourceCitation[] = [
      {
        citation_id: "c-enr-official",
        ref_kind: "retrieved_chunk",
        chunk_id: CHUNK_ENR,
        baseline_ref: null,
        claim_type: "official_requirement",
        target_section: "objectives",
        claim: "Tente de citer un enrichissement comme exigence officielle.",
      },
      {
        citation_id: "c-enr-gp",
        ref_kind: "retrieved_chunk",
        chunk_id: CHUNK_ENR,
        baseline_ref: null,
        claim_type: "pedagogical_guidance",
        target_section: "methods",
        claim: "Tente de citer un enrichissement comme Guide Pédagogique.",
      },
      {
        citation_id: "c-enr-ge",
        ref_kind: "retrieved_chunk",
        chunk_id: CHUNK_ENR,
        baseline_ref: null,
        claim_type: "evaluation_guidance",
        target_section: "assessment",
        claim: "Tente de citer un enrichissement comme Guide d'Évaluation.",
      },
      {
        citation_id: "c-base-enr-comp",
        ref_kind: "structured_baseline",
        chunk_id: null,
        baseline_ref: "baseline:competency:C_ENR",
        claim_type: "official_requirement",
        target_section: "competencies",
        claim: "Tente de citer une compétence Formateur comme officielle.",
      },
      {
        citation_id: "c-base-enr-crit",
        ref_kind: "structured_baseline",
        chunk_id: null,
        baseline_ref: "baseline:criterion:INSTRUCTOR",
        claim_type: "evaluation_guidance",
        target_section: "assessment",
        claim: "Tente de citer un critère non officiel.",
      },
    ];

    const res = verifyPedagogicalPlanCitations({
      retryEpoch: 1,
      subjectId: SUBJECT_ID,
      curriculumVersionId: CURRICULUM_VERSION_ID,
      ...maps,
      proposedCitations: proposed,
    });

    expect(res.verifiedChunkCitations).toEqual([]);
    expect(res.verifiedBaselineCitations).toEqual([]);
    expect(res.rejected).toHaveLength(5);
    expect(res.rejected.every((r) => r.reason === "OFFICIAL_CLAIM_REQUIRES_OFFICIAL_ORIGIN")).toBe(
      true,
    );
  });

  it("rejects every cross-role mismatch with DOCUMENT_CATEGORY_ROLE_MISMATCH and enforces 4-condition baseline:criterion:*", () => {
    const maps = buildFixtureMaps();
    const roleMismatchCases: NdjsonPlanSourceCitation[] = [
      {
        citation_id: "m1",
        ref_kind: "retrieved_chunk",
        chunk_id: CHUNK_GP,
        baseline_ref: null,
        claim_type: "official_requirement",
        target_section: "objectives",
        claim: "GP cité comme exigence officielle.",
      },
      {
        citation_id: "m2",
        ref_kind: "retrieved_chunk",
        chunk_id: CHUNK_PDM,
        baseline_ref: null,
        claim_type: "pedagogical_guidance",
        target_section: "methods",
        claim: "PDM cité comme guide pédagogique.",
      },
      {
        citation_id: "m3",
        ref_kind: "retrieved_chunk",
        chunk_id: CHUNK_PDM,
        baseline_ref: null,
        claim_type: "evaluation_guidance",
        target_section: "assessment",
        claim: "PDM cité comme guide d'évaluation.",
      },
      {
        citation_id: "m4",
        ref_kind: "retrieved_chunk",
        chunk_id: CHUNK_PDM,
        baseline_ref: null,
        claim_type: "instructor_enrichment",
        target_section: "general",
        claim: "PDM cité comme enrichissement Formateur.",
      },
      {
        citation_id: "m5",
        ref_kind: "structured_baseline",
        chunk_id: null,
        baseline_ref: "baseline:criterion:CE1",
        claim_type: "official_requirement",
        target_section: "objectives",
        claim: "Critère cité comme exigence officielle PDM.",
      },
      {
        citation_id: "m6",
        ref_kind: "structured_baseline",
        chunk_id: null,
        baseline_ref: "baseline:objective:0",
        claim_type: "pedagogical_guidance",
        target_section: "methods",
        claim: "Baseline citée comme guide pédagogique.",
      },
      {
        citation_id: "m7",
        ref_kind: "structured_baseline",
        chunk_id: null,
        baseline_ref: "baseline:objective:0",
        claim_type: "instructor_enrichment",
        target_section: "general",
        claim: "Baseline citée comme enrichissement Formateur.",
      },
      {
        citation_id: "m8",
        ref_kind: "structured_baseline",
        chunk_id: null,
        baseline_ref: "baseline:criterion:UNAPPROVED",
        claim_type: "evaluation_guidance",
        target_section: "assessment",
        claim: "Critère non approuvé comme critère d'évaluation.",
      },
    ];

    const res = verifyPedagogicalPlanCitations({
      retryEpoch: 1,
      subjectId: SUBJECT_ID,
      curriculumVersionId: CURRICULUM_VERSION_ID,
      ...maps,
      proposedCitations: roleMismatchCases,
    });
    expect(res.rejected).toHaveLength(roleMismatchCases.length);
    expect(res.rejected.every((r) => r.reason === "DOCUMENT_CATEGORY_ROLE_MISMATCH")).toBe(true);

    // Wrong curriculum version on baseline:criterion:* -> OUT_OF_AUTHORIZED_VERSION_SCOPE
    const wrongVer = verifyPedagogicalPlanCitations({
      retryEpoch: 1,
      subjectId: SUBJECT_ID,
      curriculumVersionId: CURRICULUM_VERSION_ID,
      ...maps,
      proposedCitations: [
        {
          citation_id: "wv",
          ref_kind: "structured_baseline",
          chunk_id: null,
          baseline_ref: "baseline:criterion:WRONG_VER",
          claim_type: "evaluation_guidance",
          target_section: "assessment",
          claim: "Critère d'une autre version de curriculum.",
        },
      ],
    });
    expect(wrongVer.rejected[0]?.reason).toBe("OUT_OF_AUTHORIZED_VERSION_SCOPE");
  });

  it("rejects fabricated chunks, unknown baselines, out-of-subject chunks, out-of-scope amendments, and 0-chunk snapshots", () => {
    const maps = buildFixtureMaps();
    const res = verifyPedagogicalPlanCitations({
      retryEpoch: 1,
      subjectId: SUBJECT_ID,
      curriculumVersionId: CURRICULUM_VERSION_ID,
      ...maps,
      proposedCitations: [
        {
          citation_id: "f1",
          ref_kind: "retrieved_chunk",
          chunk_id: "99999999-9999-4999-8999-999999999999",
          baseline_ref: null,
          claim_type: "official_requirement",
          target_section: "objectives",
          claim: "Fragment fabriqué inexistant.",
        },
        {
          citation_id: "f2",
          ref_kind: "structured_baseline",
          chunk_id: null,
          baseline_ref: "baseline:objective:999",
          claim_type: "official_requirement",
          target_section: "objectives",
          claim: "Référence baseline inventée.",
        },
        {
          citation_id: "f3",
          ref_kind: "retrieved_chunk",
          chunk_id: CHUNK_OTHER_SUBJ,
          baseline_ref: null,
          claim_type: "official_requirement",
          target_section: "objectives",
          claim: "Fragment d'une autre matière.",
        },
        {
          citation_id: "f4",
          ref_kind: "retrieved_chunk",
          chunk_id: CHUNK_UNSCOPED_ENR,
          baseline_ref: null,
          claim_type: "instructor_enrichment",
          target_section: "general",
          claim: "Amendement hors périmètre de séance.",
        },
      ],
    });
    expect(res.rejected.map((r) => r.reason)).toEqual([
      "CHUNK_NOT_IN_RETRIEVED_SET",
      "BASELINE_REF_NOT_FOUND",
      "OUT_OF_SUBJECT_SCOPE",
      "CHUNK_PROVENANCE_MISMATCH",
    ]);

    const emptyChunks = verifyPedagogicalPlanCitations({
      retryEpoch: 1,
      subjectId: SUBJECT_ID,
      curriculumVersionId: CURRICULUM_VERSION_ID,
      retrievedChunks: new Map(),
      structuredBaseline: maps.structuredBaseline,
      proposedCitations: [
        {
          citation_id: "e1",
          ref_kind: "retrieved_chunk",
          chunk_id: CHUNK_PDM,
          baseline_ref: null,
          claim_type: "official_requirement",
          target_section: "objectives",
          claim: "Citation de fragment quand 0 fragments récupérés.",
        },
      ],
    });
    expect(emptyChunks.rejected[0]?.reason).toBe("INSUFFICIENT_EVIDENCE_SOURCE_NOT_FOUND");
  });

  it("preserves every citationId -> sourceDedupeKey mapping when multiple citations share one deduped ai_run_sources row (C2 Conflict 1)", () => {
    const maps = buildFixtureMaps();
    const res = verifyPedagogicalPlanCitations({
      retryEpoch: 1,
      subjectId: SUBJECT_ID,
      curriculumVersionId: CURRICULUM_VERSION_ID,
      ...maps,
      proposedCitations: [
        {
          citation_id: "cit-a",
          ref_kind: "retrieved_chunk",
          chunk_id: CHUNK_PDM,
          baseline_ref: null,
          claim_type: "official_requirement",
          target_section: "objectives",
          claim: "Identifier les composants matériels critiques.",
        },
        {
          citation_id: "cit-b",
          ref_kind: "retrieved_chunk",
          chunk_id: CHUNK_PDM,
          baseline_ref: null,
          claim_type: "official_requirement",
          target_section: "competencies",
          claim: "  identifier   les composants matériels critiques. ",
        },
      ],
    });

    expect(res.rejected).toEqual([]);
    expect(res.uniqueChunkSourcesToPersist).toHaveLength(1);
    expect(res.verifiedChunkCitations).toHaveLength(2);
    expect(res.verifiedChunkCitations.map((c) => c.citationId)).toEqual(["cit-a", "cit-b"]);
    expect(res.verifiedChunkCitations[0]?.sourceDedupeKey).toBe(
      res.uniqueChunkSourcesToPersist[0]?.sourceDedupeKey,
    );
    expect(res.verifiedChunkCitations[1]?.sourceDedupeKey).toBe(
      res.uniqueChunkSourcesToPersist[0]?.sourceDedupeKey,
    );
  });
});
