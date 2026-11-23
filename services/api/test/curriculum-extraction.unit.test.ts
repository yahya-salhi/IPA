import { describe, expect, it } from "vitest";
import type { ParsedDocument, ParsedElement, SourceCategory } from "@ipa/contracts";
import { buildCurriculumProposal, type ParsedSource } from "../src/domain/curriculum-extraction.js";
import { validateCurriculumProposal } from "../src/domain/curriculum-validation.js";

const DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const VERSION_ID = "22222222-2222-4222-8222-222222222222";

function element(text: string, location: string): ParsedElement {
  return { kind: "text", text, location, heading_path: [], table: null };
}

function source(
  category: SourceCategory,
  filename: string,
  elements: ParsedElement[],
  warnings: ParsedDocument["warnings"] = [],
): ParsedSource {
  const document: ParsedDocument = {
    kind: "pdf",
    parser_version: "1.0.0",
    elements,
    warnings,
    page_count: 1,
  };
  return {
    documentId: DOCUMENT_ID,
    documentVersionId: VERSION_ID,
    filename,
    category,
    document,
  };
}

const subjectId = "33333333-3333-4333-8333-333333333333";

describe("buildCurriculumProposal", () => {
  it("signale chaque catégorie officielle absente", () => {
    const result = buildCurriculumProposal({
      subjectId,
      sources: [source("pdm", "PDM.pdf", [])],
    });

    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: "missing_source_category",
        fieldPath: "sources.guide_pedagogique",
        severity: "blocking",
      }),
      expect.objectContaining({
        code: "missing_source_category",
        fieldPath: "sources.guide_evaluation",
        severity: "blocking",
      }),
    ]);
  });

  it("détecte un conflit de durée entre deux sources avec leurs références", () => {
    const result = buildCurriculumProposal({
      subjectId,
      sources: [
        source("pdm", "PDM.pdf", [
          element("Module 1 Maintenance", "page 1"),
          element("Durée 100 heures", "page 2"),
        ]),
        source("guide_pedagogique", "Guide.pdf", [
          element("Module 1 Maintenance", "page 4"),
          element("Durée 120 heures", "page 5"),
        ]),
        source("guide_evaluation", "Evaluation.pdf", []),
      ],
    });

    expect(result.proposal.conflicts).toEqual([
      {
        fieldPath: "modules[0].plannedHours",
        values: [
          {
            value: "100",
            reference: {
              documentId: DOCUMENT_ID,
              documentVersionId: VERSION_ID,
              location: "page 2",
            },
          },
          {
            value: "120",
            reference: {
              documentId: DOCUMENT_ID,
              documentVersionId: VERSION_ID,
              location: "page 5",
            },
          },
        ],
      },
    ]);
    expect(
      validateCurriculumProposal(result.proposal).issues.some(
        (issue) => issue.code === "unresolved_conflict",
      ),
    ).toBe(true);
  });

  it("préserve la gravité bloquante et la référence d'une page malformée", () => {
    const result = buildCurriculumProposal({
      subjectId,
      sources: [
        source(
          "pdm",
          "PDM.pdf",
          [],
          [
            {
              code: "malformed_page",
              severity: "blocking",
              message: "Page illisible",
              location: "page 2",
            },
          ],
        ),
        source("guide_pedagogique", "Guide.pdf", []),
        source("guide_evaluation", "Evaluation.pdf", []),
      ],
    });

    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: "malformed_page",
        severity: "blocking",
        fieldPath: "PDM.pdf:page 2",
        references: [
          { documentId: DOCUMENT_ID, documentVersionId: VERSION_ID, location: "page 2" },
        ],
      }),
    ]);
  });

  it("extrait le total officiel avec provenance lorsqu'il est indiqué dans les sources", () => {
    const result = buildCurriculumProposal({
      subjectId,
      sources: [
        source("pdm", "PDM.pdf", [
          element("Durée totale : 300 heures", "page 1"),
          element("Module 1 Maintenance", "page 2"),
          element("Durée 300 heures", "page 2"),
        ]),
        source("guide_pedagogique", "Guide.pdf", []),
        source("guide_evaluation", "Evaluation.pdf", []),
      ],
    });

    expect(result.proposal.approvedTotalsHours).toEqual({
      value: 300,
      references: [{ documentId: DOCUMENT_ID, documentVersionId: VERSION_ID, location: "page 1" }],
    });
    expect(result.proposal.conflicts).toEqual([]);
  });

  it("laisse approvedTotalsHours absent quand aucune source officielle n'énonce de total", () => {
    const result = buildCurriculumProposal({
      subjectId,
      sources: [
        source("pdm", "PDM.pdf", [
          element("Module 1 Maintenance", "page 1"),
          element("Durée 100 heures", "page 1"),
        ]),
        source("guide_pedagogique", "Guide.pdf", []),
        source("guide_evaluation", "Evaluation.pdf", []),
      ],
    });

    expect(result.proposal.approvedTotalsHours).toBeUndefined();
    expect(result.proposal.conflicts).toEqual([]);
  });

  it("crée un conflit sans choisir de valeur quand deux sources officielles contredisent le total", () => {
    const result = buildCurriculumProposal({
      subjectId,
      sources: [
        source("pdm", "PDM.pdf", [element("Durée totale : 300 heures", "page 1")]),
        source("guide_pedagogique", "Guide.pdf", [
          element("Volume horaire total : 280 h", "page 3"),
        ]),
        source("guide_evaluation", "Evaluation.pdf", []),
      ],
    });

    expect(result.proposal.approvedTotalsHours).toBeUndefined();
    expect(result.proposal.conflicts).toEqual([
      {
        fieldPath: "approvedTotalsHours",
        values: [
          {
            value: "300",
            reference: {
              documentId: DOCUMENT_ID,
              documentVersionId: VERSION_ID,
              location: "page 1",
            },
          },
          {
            value: "280",
            reference: {
              documentId: DOCUMENT_ID,
              documentVersionId: VERSION_ID,
              location: "page 3",
            },
          },
        ],
      },
    ]);
    expect(
      validateCurriculumProposal(result.proposal).issues.some(
        (issue) =>
          issue.code === "unresolved_conflict" &&
          issue.fieldPath === "approvedTotalsHours" &&
          issue.severity === "blocking",
      ),
    ).toBe(true);
  });
});
