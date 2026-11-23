import { describe, expect, it } from "vitest";
import type { CurriculumProposal, ProvenanceReference } from "@ipa/contracts";
import {
  canApproveCurriculum,
  validateCurriculumProposal,
} from "../src/domain/curriculum-validation.js";

const DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const VERSION_ID = "22222222-2222-4222-8222-222222222222";

function reference(location: string): ProvenanceReference {
  return { documentId: DOCUMENT_ID, documentVersionId: VERSION_ID, location };
}

function referencedText(value: string) {
  return { value, references: [reference("page 4")] };
}

function referencedHours(value: number) {
  return { value, references: [reference("page 12")] };
}

function validProposal(): CurriculumProposal {
  return {
    subjectId: "33333333-3333-4333-8333-333333333333",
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
        plannedHours: referencedHours(60),
        objectives: [referencedText("Diagnostiquer un poste")],
        competencyCodes: [referencedText("C01")],
        seances: [
          {
            title: referencedText("Séance 1"),
            plannedMinutes: { value: 90, references: [reference("page 20")] },
          },
        ],
      },
      {
        code: referencedText("S2"),
        moduleCode: referencedText("M1"),
        title: referencedText("Séquence 2"),
        plannedHours: referencedHours(40),
        objectives: [],
        competencyCodes: [],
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
    approvedTotalsHours: referencedHours(100),
  };
}

function setFirstSequenceHours(proposal: CurriculumProposal, hours: number): void {
  const firstSequence = proposal.sequences[0];
  if (!firstSequence) throw new Error("fixture: séquence manquante");
  firstSequence.plannedHours = { ...firstSequence.plannedHours, value: hours };
}

function firstModule(proposal: CurriculumProposal) {
  const module = proposal.modules[0];
  if (!module) throw new Error("fixture: module manquant");
  return module;
}

describe("validateCurriculumProposal", () => {
  it("accepte un curriculum dont les durées et les compétences sont traçables", () => {
    const report = validateCurriculumProposal(validProposal());

    expect(report.issues).toEqual([]);
    expect(canApproveCurriculum(report)).toBe(true);
  });

  it("bloque l'approbation si les durées des séquences ne correspondent pas au module", () => {
    const proposal = validProposal();
    setFirstSequenceHours(proposal, 50);

    const report = validateCurriculumProposal(proposal);

    expect(report.issues).toEqual([
      expect.objectContaining({
        code: "module_hours_mismatch",
        severity: "blocking",
        fieldPath: "modules[0].plannedHours",
      }),
    ]);
    expect(canApproveCurriculum(report)).toBe(false);
  });

  it("bloque l'approbation si le total des modules ne correspond pas au total officiel", () => {
    const proposal = validProposal();
    proposal.approvedTotalsHours = referencedHours(120);

    const report = validateCurriculumProposal(proposal);

    expect(report.issues).toEqual([
      expect.objectContaining({
        code: "total_hours_mismatch",
        severity: "blocking",
        fieldPath: "approvedTotalsHours",
      }),
    ]);
    expect(canApproveCurriculum(report)).toBe(false);
  });

  it("bloque l'approbation si approvedTotalsHours n'a aucune provenance", () => {
    const proposal = validProposal();
    proposal.approvedTotalsHours = { value: 100, references: [] };

    const report = validateCurriculumProposal(proposal);

    expect(report.issues).toEqual([
      expect.objectContaining({
        code: "missing_reference",
        severity: "blocking",
        fieldPath: "approvedTotalsHours",
      }),
    ]);
    expect(canApproveCurriculum(report)).toBe(false);
  });

  it("n'émet pas de blocage ni d'écart si aucun total officiel n'est présent", () => {
    const proposal = validProposal();
    delete proposal.approvedTotalsHours;

    const report = validateCurriculumProposal(proposal, { subjectPlannedHours: 300 });

    expect(report.issues).toEqual([]);
    expect(canApproveCurriculum(report)).toBe(true);
  });

  it("signale sans bloquer un écart entre le total officiel et subjects.planned_hours", () => {
    const proposal = validProposal();

    const report = validateCurriculumProposal(proposal, { subjectPlannedHours: 300 });

    expect(report.issues).toEqual([
      expect.objectContaining({
        code: "subject_hours_discrepancy",
        severity: "warning",
        fieldPath: "approvedTotalsHours",
      }),
    ]);
    expect(canApproveCurriculum(report)).toBe(true);
  });

  it("signale une valeur extraite sans référence de source", () => {
    const proposal = validProposal();
    firstModule(proposal).code.references = [];

    const report = validateCurriculumProposal(proposal);

    expect(report.issues).toEqual([
      expect.objectContaining({
        code: "missing_reference",
        severity: "blocking",
        fieldPath: "modules[0].code",
        message:
          "Cette valeur extraite n'a aucune référence de source et ne peut pas être approuvée.",
      }),
    ]);
    expect(canApproveCurriculum(report)).toBe(false);
  });

  it("présente les références concurrentes quand deux sources se contredisent", () => {
    const proposal = validProposal();
    proposal.conflicts.push({
      fieldPath: "modules[0].plannedHours",
      values: [
        { value: "100", reference: reference("page 12") },
        { value: "120", reference: reference("page 8") },
      ],
    });

    const report = validateCurriculumProposal(proposal);

    expect(report.issues).toEqual([
      expect.objectContaining({
        code: "unresolved_conflict",
        severity: "blocking",
        fieldPath: "modules[0].plannedHours",
        competingReferences: [reference("page 12"), reference("page 8")],
      }),
    ]);
    expect(canApproveCurriculum(report)).toBe(false);
  });

  it("signale un code de compétence dupliqué", () => {
    const proposal = validProposal();
    const firstCompetency = proposal.competencies[0];
    if (!firstCompetency) throw new Error("fixture: compétence manquante");
    proposal.competencies.push({ ...firstCompetency });

    const report = validateCurriculumProposal(proposal);

    expect(report.issues).toEqual([
      expect.objectContaining({
        code: "duplicate_competency_code",
        severity: "blocking",
        fieldPath: "competencies[1].code",
      }),
    ]);
    expect(canApproveCurriculum(report)).toBe(false);
  });

  it("étiquette sans bloquer un code défini par le formateur", () => {
    const proposal = validProposal();
    const firstCompetency = proposal.competencies[0];
    if (!firstCompetency) throw new Error("fixture: compétence manquante");
    firstCompetency.origin = "instructor_defined";

    const report = validateCurriculumProposal(proposal);

    expect(report.issues).toEqual([
      expect.objectContaining({
        code: "instructor_defined_code",
        severity: "warning",
        fieldPath: "competencies[0].code",
      }),
    ]);
    expect(canApproveCurriculum(report)).toBe(true);
  });

  it("signale une séquence rattachée à un module inconnu", () => {
    const proposal = validProposal();
    const firstSequence = proposal.sequences[0];
    if (!firstSequence) throw new Error("fixture: séquence manquante");
    firstSequence.moduleCode = referencedText("M-INCONNU");

    const report = validateCurriculumProposal(proposal);

    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "sequence_outside_module",
          severity: "blocking",
          fieldPath: "sequences[0].moduleCode",
        }),
      ]),
    );
    expect(canApproveCurriculum(report)).toBe(false);
  });

  it("autorise l'approbation après une décision documentée sur un conflit", () => {
    const proposal = validProposal();
    proposal.conflicts.push({
      fieldPath: "modules[0].plannedHours",
      values: [
        { value: "100", reference: reference("page 12") },
        { value: "120", reference: reference("page 8") },
      ],
    });
    const report = validateCurriculumProposal(proposal);
    const conflict = report.issues[0];
    if (!conflict) throw new Error("conflit attendu");

    conflict.resolution = {
      decision: "La durée du PDM fait foi ; le guide est obsolète sur ce point.",
      decidedBy: "44444444-4444-4444-8444-444444444444",
      decidedAt: "2026-11-18T12:00:00.000Z",
    };

    expect(canApproveCurriculum(report)).toBe(true);
  });

  it("ne lève jamais un blocage déterministe avec une simple résolution textuelle", () => {
    const proposal = validProposal();
    proposal.approvedTotalsHours = referencedHours(120);
    const report = validateCurriculumProposal(proposal);
    const mismatch = report.issues.find((issue) => issue.code === "total_hours_mismatch");
    if (!mismatch) throw new Error("blocage de durée attendu");

    mismatch.resolution = {
      decision: "C'est bon, validé oralement.",
      decidedBy: "44444444-4444-4444-8444-444444444444",
      decidedAt: "2026-11-18T12:00:00.000Z",
    };

    expect(canApproveCurriculum(report)).toBe(false);
  });

  it("lève le blocage après correction des données et revalidation", () => {
    const proposal = validProposal();
    proposal.approvedTotalsHours = referencedHours(120);
    expect(canApproveCurriculum(validateCurriculumProposal(proposal))).toBe(false);

    proposal.approvedTotalsHours = referencedHours(100);
    const revalidated = validateCurriculumProposal(proposal);
    expect(revalidated.issues).toEqual([]);
    expect(canApproveCurriculum(revalidated)).toBe(true);
  });

  it("émet untraceable_competency_code pour un code sans source officielle", () => {
    const proposal = validProposal();
    const firstSequence = proposal.sequences[0];
    if (!firstSequence) throw new Error("fixture: séquence manquante");
    firstSequence.competencyCodes = [{ value: "C-INCONNU", references: [reference("page 9")] }];

    const report = validateCurriculumProposal(proposal);

    expect(report.issues).toEqual([
      expect.objectContaining({
        code: "untraceable_competency_code",
        severity: "blocking",
        fieldPath: "sequences[0].competencyCodes[0]",
        references: [reference("page 9")],
      }),
    ]);
    expect(canApproveCurriculum(report)).toBe(false);
  });

  it("ne marque pas un code défini par le formateur comme compétence officielle non traçable", () => {
    const proposal = validProposal();
    const firstSequence = proposal.sequences[0];
    const competency = proposal.competencies[0];
    if (!firstSequence || !competency) throw new Error("fixture incomplète");
    firstSequence.competencyCodes = [{ value: "C-LOCAL", references: [] }];
    competency.code = { value: "C-LOCAL", references: [] };
    competency.origin = "instructor_defined";

    const report = validateCurriculumProposal(proposal);

    expect(report.issues.some((issue) => issue.code === "untraceable_competency_code")).toBe(false);
  });
});
