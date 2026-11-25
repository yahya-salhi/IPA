import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { CurriculumProposal } from "@ipa/contracts";
import { diffCurriculumProposals } from "../src/domain/curriculum-diff.js";

const SUBJECT_ID = randomUUID();
const DOC_PDM_ID = randomUUID();
const DOC_GP_ID = randomUUID();
const PDM_V1_ID = randomUUID();
const PDM_V2_ID = randomUUID();
const GP_V1_ID = randomUUID();

function ref(documentId: string, documentVersionId: string, location = "p. 1") {
  return [{ documentId, documentVersionId, location }];
}

function makeBaseProposal(): CurriculumProposal {
  const r = ref(DOC_PDM_ID, PDM_V1_ID);
  return {
    subjectId: SUBJECT_ID,
    modules: [
      {
        moduleNumber: { value: "01", references: r },
        normalizedModuleNumber: "1",
        code: { value: "M01", references: r },
        title: { value: "Maintenance matérielle", references: r },
        plannedHours: { value: 40, references: r },
        objectives: [{ value: "Diagnostiquer un PC", references: r }],
        competencyCodes: [{ value: "C01", references: r }],
        evaluationCriteriaCodes: [{ value: "E01", references: r }],
        sourceCoverage: ["pdm"],
        occurrenceIds: [],
      },
      {
        moduleNumber: { value: "02", references: r },
        normalizedModuleNumber: "2",
        code: { value: "M02", references: r },
        title: { value: "Réseaux locaux", references: r },
        plannedHours: { value: 30, references: r },
        objectives: [],
        competencyCodes: [{ value: "C02", references: r }],
        evaluationCriteriaCodes: [],
        sourceCoverage: ["pdm"],
        occurrenceIds: [],
      },
    ],
    sequences: [
      {
        code: { value: "S01", references: r },
        moduleCode: { value: "M01", references: r },
        title: { value: "Diagnostic BIOS", references: r },
        plannedHours: { value: 20, references: r },
        objectives: [{ value: "Identifier les bips POST", references: r }],
        competencyCodes: [{ value: "C01", references: r }],
        seances: [
          {
            title: { value: "Séance 1 — Carte mère", references: r },
            plannedMinutes: { value: 120, references: r },
          },
          {
            title: { value: "Séance 2 — Alimentation", references: r },
            plannedMinutes: { value: 90, references: r },
          },
        ],
      },
    ],
    competencies: [
      {
        code: { value: "C01", references: r },
        description: { value: "Diagnostiquer une panne matérielle", references: r },
        origin: "official",
      },
      {
        code: { value: "C02", references: r },
        description: { value: "Configurer un réseau local", references: r },
        origin: "official",
      },
    ],
    evaluationCriteria: [
      {
        code: { value: "E01", references: r },
        description: { value: "Diagnostic exact sous 30 min", references: r },
      },
    ],
    conflicts: [],
    unmappedLocations: [],
    moduleOccurrences: [],
    unassignedOccurrences: [],
    approvedTotalsHours: { value: 70, references: r },
  };
}

describe("diffCurriculumProposals (deterministic structural diff)", () => {
  it("classifies added, removed, modified, and unchanged elements across all layers and source versions", () => {
    const v1 = makeBaseProposal();
    const r2 = ref(DOC_PDM_ID, PDM_V2_ID, "p. 2");

    const v2: CurriculumProposal = {
      ...structuredClone(v1),
      approvedTotalsHours: { value: 75, references: r2 },
      modules: [
        // Module 1 modified (normalized "1" matches "01"): hours 40 -> 45
        {
          ...v1.modules[0]!,
          moduleNumber: { value: "1", references: r2 },
          plannedHours: { value: 45, references: r2 },
        },
        // Module 2 unchanged
        v1.modules[1]!,
        // Module 3 added
        {
          moduleNumber: { value: "03", references: r2 },
          normalizedModuleNumber: "3",
          code: { value: "M03", references: r2 },
          title: { value: "Sécurité poste", references: r2 },
          plannedHours: { value: 15, references: r2 },
          objectives: [],
          competencyCodes: [],
          evaluationCriteriaCodes: [],
          sourceCoverage: ["pdm"],
          occurrenceIds: [],
        },
      ],
      sequences: [
        {
          ...v1.sequences[0]!,
          seances: [
            // Séance 1 modified (120 -> 150 min)
            {
              title: { value: "Séance 1 — Carte mère", references: r2 },
              plannedMinutes: { value: 150, references: r2 },
            },
            // Séance 2 removed, Séance 3 added
            {
              title: { value: "Séance 3 — Mémoire RAM", references: r2 },
              plannedMinutes: { value: 90, references: r2 },
            },
          ],
        },
      ],
      competencies: [
        v1.competencies[0]!,
        // C02 removed, C03 added
        {
          code: { value: "C03", references: r2 },
          description: { value: "Sécuriser le poste de travail", references: r2 },
          origin: "official",
        },
      ],
      evaluationCriteria: [
        {
          code: { value: "E01", references: r2 },
          description: { value: "Diagnostic exact sous 20 min", references: r2 },
        },
      ],
    };

    const diff = diffCurriculumProposals(v1, v2, {
      fromSources: [
        {
          documentId: DOC_PDM_ID,
          category: "pdm",
          versionId: PDM_V1_ID,
          versionNumber: 1,
          originalFilename: "pdm_v1.pdf",
          sha256: "a".repeat(64),
        },
      ],
      toSources: [
        {
          documentId: DOC_PDM_ID,
          category: "pdm",
          versionId: PDM_V2_ID,
          versionNumber: 2,
          originalFilename: "pdm_v2.pdf",
          sha256: "b".repeat(64),
        },
        {
          documentId: DOC_GP_ID,
          category: "guide_pedagogique",
          versionId: GP_V1_ID,
          versionNumber: 1,
          originalFilename: "gp_v1.pdf",
          sha256: "c".repeat(64),
        },
      ],
    });

    expect(diff.officialTotalHours).toEqual({
      changeKind: "modified",
      before: 70,
      after: 75,
    });

    expect(diff.modules.find((m) => m.key === "module:1")).toMatchObject({
      changeKind: "modified",
      changedFields: [{ field: "plannedHours", before: 40, after: 45 }],
    });
    expect(diff.modules.find((m) => m.key === "module:2")?.changeKind).toBe("unchanged");
    expect(diff.modules.find((m) => m.key === "module:3")?.changeKind).toBe("added");

    expect(diff.seances.find((s) => s.label.includes("Carte mère"))).toMatchObject({
      changeKind: "modified",
      changedFields: [{ field: "plannedMinutes", before: 120, after: 150 }],
    });
    expect(diff.seances.find((s) => s.label.includes("Alimentation"))?.changeKind).toBe("removed");
    expect(diff.seances.find((s) => s.label.includes("Mémoire RAM"))?.changeKind).toBe("added");

    expect(diff.competencies.find((c) => c.key === "competency:C01")?.changeKind).toBe("unchanged");
    expect(diff.competencies.find((c) => c.key === "competency:C02")?.changeKind).toBe("removed");
    expect(diff.competencies.find((c) => c.key === "competency:C03")?.changeKind).toBe("added");

    expect(diff.evaluationCriteria[0]).toMatchObject({
      key: "criterion:E01",
      changeKind: "modified",
    });

    expect(diff.sourceVersions.find((s) => s.documentId === DOC_PDM_ID)?.changeKind).toBe(
      "modified",
    );
    expect(diff.sourceVersions.find((s) => s.documentId === DOC_GP_ID)?.changeKind).toBe("added");

    expect(diff.summary.addedCount).toBeGreaterThan(0);
    expect(diff.summary.removedCount).toBeGreaterThan(0);
    expect(diff.summary.modifiedCount).toBeGreaterThan(0);
    expect(diff.summary.unchangedCount).toBeGreaterThan(0);
  });

  it("reports zero changes when two identical proposals are compared", () => {
    const v1 = makeBaseProposal();
    const diff = diffCurriculumProposals(v1, structuredClone(v1));
    expect(diff.officialTotalHours.changeKind).toBe("unchanged");
    expect(diff.summary.addedCount).toBe(0);
    expect(diff.summary.removedCount).toBe(0);
    expect(diff.summary.modifiedCount).toBe(0);
    expect(diff.summary.unchangedCount).toBeGreaterThan(0);
  });
});
