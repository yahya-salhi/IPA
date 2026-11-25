import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  verifyModelCitations,
  type AuthorizedSourceMetadata,
  type KnownSourceVersionOwner,
} from "../src/domain/citation-verifier.js";
import { evaluateEffectiveAiAvailability } from "../src/services/ai-status-service.js";

const SUBJECT_A = randomUUID();
const SUBJECT_B = randomUUID();
const PDF_DOC_ID = randomUUID();
const PDF_VER_ID = randomUUID();
const UNSELECTED_VER_ID = randomUUID();
const FOREIGN_VER_ID = randomUUID();
const DOCX_DOC_ID = randomUUID();
const DOCX_VER_ID = randomUUID();

function buildFixture() {
  const authorizedSources = new Map<string, AuthorizedSourceMetadata>([
    [
      PDF_VER_ID,
      {
        documentId: PDF_DOC_ID,
        documentVersionId: PDF_VER_ID,
        subjectId: SUBJECT_A,
        mimeType: "application/pdf",
        originalFilename: "pdm.pdf",
        versionNumber: 1,
        pageCount: 10,
        knownLocations: new Set(["page 1", "page 2"]),
      },
    ],
    [
      DOCX_VER_ID,
      {
        documentId: DOCX_DOC_ID,
        documentVersionId: DOCX_VER_ID,
        subjectId: SUBJECT_A,
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        originalFilename: "guide.docx",
        versionNumber: 1,
        pageCount: null,
        knownLocations: new Set(["Module 1 > Séquence 1"]),
      },
    ],
  ]);

  const knownVersionOwners = new Map<string, KnownSourceVersionOwner>([
    [PDF_VER_ID, { documentVersionId: PDF_VER_ID, subjectId: SUBJECT_A }],
    [DOCX_VER_ID, { documentVersionId: DOCX_VER_ID, subjectId: SUBJECT_A }],
    [UNSELECTED_VER_ID, { documentVersionId: UNSELECTED_VER_ID, subjectId: SUBJECT_A }],
    [FOREIGN_VER_ID, { documentVersionId: FOREIGN_VER_ID, subjectId: SUBJECT_B }],
  ]);

  return { authorizedSources, knownVersionOwners };
}

describe("verifyModelCitations (pure server-side citation verification)", () => {
  it("accepts valid PDF and DOCX citations and deduplicates identical claims", () => {
    const { authorizedSources, knownVersionOwners } = buildFixture();
    const res = verifyModelCitations({
      retryEpoch: 1,
      subjectId: SUBJECT_A,
      authorizedSources,
      knownVersionOwners,
      proposedCitations: [
        {
          document_version_id: PDF_VER_ID,
          page_number: 3,
          section: null,
          claim: "Durée prescrite vérifiée.",
        },
        {
          document_version_id: PDF_VER_ID,
          page_number: 3,
          section: null,
          claim: "  Durée   prescrite vérifiée. ",
        },
        {
          document_version_id: DOCX_VER_ID,
          page_number: null,
          section: "Module 1 > Séquence 1",
          claim: "Objectif pédagogique présent.",
        },
      ],
    });

    expect(res.rejected).toHaveLength(0);
    expect(res.warnings).toHaveLength(0);
    expect(res.verified).toHaveLength(2);
    expect(res.verified[0]?.verificationScope).toBe("identity_and_scope_only");
    expect(res.verified[0]?.pageNumber).toBe(3);
    expect(res.verified[1]?.pageNumber).toBeNull();
    expect(res.verified[1]?.section).toBe("Module 1 > Séquence 1");
  });

  it("rejects nonexistent, cross-subject, unselected-version, out-of-bounds PDF page, and PDF-page-on-DOCX citations", () => {
    const { authorizedSources, knownVersionOwners } = buildFixture();
    const missingId = randomUUID();
    const res = verifyModelCitations({
      retryEpoch: 2,
      subjectId: SUBJECT_A,
      authorizedSources,
      knownVersionOwners,
      proposedCitations: [
        { document_version_id: "not-a-uuid", page_number: 1, claim: "bad id" },
        { document_version_id: missingId, page_number: 1, claim: "missing" },
        { document_version_id: FOREIGN_VER_ID, page_number: 1, claim: "cross subject" },
        { document_version_id: UNSELECTED_VER_ID, page_number: 1, claim: "unselected" },
        { document_version_id: PDF_VER_ID, page_number: 0, claim: "page 0" },
        { document_version_id: PDF_VER_ID, page_number: 11, claim: "page 11 > 10" },
        { document_version_id: DOCX_VER_ID, page_number: 1, section: "Module 1 > Séquence 1", claim: "pdf page on docx" },
        { document_version_id: DOCX_VER_ID, page_number: null, section: "Section inventée", claim: "unknown docx section" },
      ],
    });

    expect(res.verified).toHaveLength(0);
    expect(res.rejected.map((r) => r.reason)).toEqual([
      "SOURCE_NOT_FOUND",
      "SOURCE_NOT_FOUND",
      "OUT_OF_SUBJECT_SCOPE",
      "OUT_OF_AUTHORIZED_VERSION_SCOPE",
      "INVALID_PAGE_NUMBER",
      "PAGE_OUT_OF_BOUNDS",
      "PDF_PAGE_SEMANTICS_ON_NON_PDF",
      "INVALID_LOCATION_REFERENCE",
    ]);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]?.code).toBe("UNVERIFIED_SOURCE_REFERENCE_REJECTED");
    expect(res.warnings[0]?.requiresInstructorReview).toBe(true);
  });
});

describe("evaluateEffectiveAiAvailability — all 8 boolean combinations", () => {
  const cases: Array<[boolean, boolean, boolean, boolean]> = [
    [false, false, false, false],
    [false, false, true, false],
    [false, true, false, false],
    [false, true, true, false],
    [true, false, false, false],
    [true, false, true, false],
    [true, true, false, false],
    [true, true, true, true],
  ];

  it.each(cases)(
    "AI_ENABLED=%s, AI_ENGINE_ENABLED=%s, db.ai_enabled=%s -> effective=%s",
    (envApiEnabled, envEngineEnabled, runtimeEnabled, expected) => {
      const result = evaluateEffectiveAiAvailability({
        envApiEnabled,
        engineReachable: true,
        envEngineEnabled,
        runtimeEnabled,
      });
      expect(result.effectiveEnabled).toBe(expected);
      if (expected) {
        expect(result.disableReasons).toEqual([]);
      } else {
        expect(result.disableReasons.length).toBeGreaterThan(0);
      }
    },
  );
});
