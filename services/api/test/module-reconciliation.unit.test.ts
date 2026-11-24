import { describe, expect, it } from "vitest";
import {
  subjectCreateInputSchema,
  type ParsedDocument,
  type ParsedElement,
  type SourceCategory,
} from "@ipa/contracts";
import { buildCurriculumProposal, type ParsedSource } from "../src/domain/curriculum-extraction.js";
import {
  canApproveCurriculum,
  validateCurriculumProposal,
} from "../src/domain/curriculum-validation.js";
import {
  cleanRawModuleNumber,
  compareNormalizedModuleNumbers,
  normalizeModuleNumber,
  parseFrenchHours,
} from "../src/domain/module-identity.js";

const SUBJECT_ID = "33333333-3333-4333-8333-333333333333";
const PDM_DOC = "11111111-1111-4111-8111-111111111111";
const PDM_VER = "11111111-1111-4111-8111-111111111112";
const GP_DOC = "22222222-2222-4222-8222-222222222221";
const GP_VER = "22222222-2222-4222-8222-222222222222";
const GE_DOC = "33333333-3333-4333-8333-333333333331";
const GE_VER = "33333333-3333-4333-8333-333333333332";

function textEl(text: string, location: string): ParsedElement {
  return { kind: "text", text, location, heading_path: [], table: null };
}

function tableEl(table: string[][], location: string): ParsedElement {
  return { kind: "table", text: "", location, heading_path: [], table };
}

function makeSource(
  category: SourceCategory,
  filename: string,
  elements: ParsedElement[],
): ParsedSource {
  const ids =
    category === "pdm"
      ? { documentId: PDM_DOC, documentVersionId: PDM_VER }
      : category === "guide_pedagogique"
        ? { documentId: GP_DOC, documentVersionId: GP_VER }
        : { documentId: GE_DOC, documentVersionId: GE_VER };
  const document: ParsedDocument = {
    kind: "pdf",
    parser_version: "1.0.0",
    elements,
    warnings: [],
    page_count: Math.max(1, elements.length),
  };
  return { ...ids, filename, category, document };
}

describe("module-identity normalization & duration parsing", () => {
  it("normalise les zéros initiaux mono-segment tout en gardant distincts les segments hiérarchiques et alphanumériques", () => {
    // Zéros initiaux mono-segment
    expect(normalizeModuleNumber("01")).toBe("1");
    expect(normalizeModuleNumber("001")).toBe("1");
    expect(normalizeModuleNumber("1")).toBe("1");
    expect(normalizeModuleNumber("017")).toBe("17");
    expect(normalizeModuleNumber("17")).toBe("17");
    expect(normalizeModuleNumber("MODULE N° :15")).toBe("15");
    expect(normalizeModuleNumber("M01")).toBe("M1");
    expect(normalizeModuleNumber("M1")).toBe("M1");
    expect(normalizeModuleNumber("m 01")).toBe("M1");
    expect(normalizeModuleNumber("A01")).toBe("A1");
    expect(normalizeModuleNumber("01A")).toBe("1A");
    expect(normalizeModuleNumber("MOD01")).toBe("MOD1");

    // Segments internes/hiérarchiques : le zéro-padding interne est conservé (approche conservatrice)
    expect(normalizeModuleNumber("1.01")).toBe("1.01");
    expect(normalizeModuleNumber("1.1")).toBe("1.1");
    expect(normalizeModuleNumber("1.01")).not.toBe(normalizeModuleNumber("1.1"));
    expect(normalizeModuleNumber("1.02")).toBe("1.02");
    expect(normalizeModuleNumber("1.02")).not.toBe(normalizeModuleNumber("1.2"));
    expect(normalizeModuleNumber("A-01")).toBe("A-01");
    expect(normalizeModuleNumber("A-01")).not.toBe(normalizeModuleNumber("A01"));
    expect(normalizeModuleNumber("A-01")).not.toBe(normalizeModuleNumber("A-1"));
    expect(normalizeModuleNumber("A-02")).toBe("A-02");
    expect(normalizeModuleNumber("01-B")).toBe("01-B");
    expect(normalizeModuleNumber("01-B")).not.toBe(normalizeModuleNumber("1-B"));

    // Identifiants distincts qui ne doivent jamais entrer en collision
    expect(normalizeModuleNumber("1")).not.toBe(normalizeModuleNumber("10"));
    expect(normalizeModuleNumber("M01")).not.toBe(normalizeModuleNumber("M02"));
    expect(normalizeModuleNumber("M01")).not.toBe(normalizeModuleNumber("A01"));
    expect(normalizeModuleNumber("M01")).not.toBe(normalizeModuleNumber("01"));
    expect(normalizeModuleNumber("MOD01")).not.toBe(normalizeModuleNumber("01"));
    expect(normalizeModuleNumber("1A")).not.toBe(normalizeModuleNumber("1B"));
    expect(normalizeModuleNumber("1.1")).not.toBe(normalizeModuleNumber("1.2"));

    // Valeurs brutes conservées intactes sans altérer les chiffres d'origine
    expect(cleanRawModuleNumber("MODULE N°01")).toBe("01");
    expect(cleanRawModuleNumber("017")).toBe("017");
    expect(cleanRawModuleNumber("1.01")).toBe("1.01");
    expect(cleanRawModuleNumber("A-01")).toBe("A-01");
    expect(cleanRawModuleNumber("M01")).toBe("M01");

    // Valeurs absentes, illisibles ou codes programme rejetés (cohérent avec subjectCreateInputSchema)
    expect(normalizeModuleNumber("")).toBeNull();
    expect(normalizeModuleNumber("???")).toBeNull();
    expect(normalizeModuleNumber("EL-02-2001")).toBeNull();
    expect(normalizeModuleNumber("EL-02.2001")).toBeNull();

    for (const valid of ["017", "17", "1.01", "1.1", "M01", "M1", "A-01", "A01", "1A", "1B"]) {
      expect(
        subjectCreateInputSchema.safeParse({
          code: "TEST-01",
          name: "Test",
          moduleNumber: valid,
          targetAudience: "BTP",
          plannedHours: 30,
        }).success,
      ).toBe(true);
    }
    for (const invalid of ["EL-02-2001", "EL-02.2001", "ABC", "???"]) {
      expect(
        subjectCreateInputSchema.safeParse({
          code: "TEST-01",
          name: "Test",
          moduleNumber: invalid,
          targetAudience: "BTP",
          plannedHours: 30,
        }).success,
      ).toBe(false);
    }

    expect(["10", "2", "1", "M2", "A1"].sort(compareNormalizedModuleNumbers)).toEqual([
      "1",
      "2",
      "10",
      "A1",
      "M2",
    ]);
  });

  it("garde 1.01 et 1.1 distincts en réconciliation et signale l'ambiguïté plutôt que de les fusionner silencieusement", () => {
    const result = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [
        makeSource("pdm", "PDM.pdf", [
          textEl("MODULE N° 1.01 : Maintenance matérielle\nDurée : 30 h", "page 1"),
        ]),
        makeSource("guide_pedagogique", "GP.pdf", [
          textEl("Module 1.1 : Maintenance matérielle\nDurée : 30 heures", "page 2"),
        ]),
        makeSource("guide_evaluation", "GE.pdf", []),
      ],
    });

    // Jamais fusionnés silencieusement : les deux identifiants et leurs valeurs brutes sont préservés
    expect(result.proposal.modules).toHaveLength(2);
    expect(result.proposal.modules.map((m) => m.moduleNumber?.value)).toEqual(["1.01", "1.1"]);
    expect(result.proposal.modules.map((m) => m.normalizedModuleNumber)).toEqual(["1.01", "1.1"]);
    expect(result.proposal.modules.every((m) => m.reconciliationStatus === "conflict")).toBe(true);

    // L'ambiguïté est exposée comme blocage module_title_collision
    const report = validateCurriculumProposal(result.proposal);
    expect(
      report.issues.some(
        (issue) => issue.code === "module_title_collision" && issue.severity === "blocking",
      ),
    ).toBe(true);
    expect(canApproveCurriculum(report)).toBe(false);

    // En mode ciblé sur "1.01", "1.1" ne fuit jamais dans "1.01"
    const scoped = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [
        makeSource("pdm", "PDM.pdf", [
          textEl("MODULE N° 1.01 : Maintenance matérielle\nDurée : 30 h", "page 1"),
        ]),
        makeSource("guide_pedagogique", "GP.pdf", [
          textEl("Module 1.1 : Réseaux locaux\nDurée : 45 heures", "page 2"),
        ]),
        makeSource("guide_evaluation", "GE.pdf", []),
      ],
      targetModuleNumber: "1.01",
    });
    expect(scoped.proposal.modules).toHaveLength(1);
    expect(scoped.proposal.modules[0]?.moduleNumber?.value).toBe("1.01");
    expect(scoped.proposal.modules[0]?.sourceCoverage).toEqual(["pdm"]);
  });

  it("analyse les formats horaires français sans jamais assimiler une absence à zéro", () => {
    expect(parseFrenchHours("30 h")).toBe(30);
    expect(parseFrenchHours("90h heures Théorie : 30%")).toBe(90);
    expect(parseFrenchHours("4,5 heures")).toBe(4.5);
    expect(parseFrenchHours("5 h 30’")).toBe(5.5);
    expect(parseFrenchHours("6h15’")).toBe(6.25);
    expect(parseFrenchHours("0 h")).toBe(0);
    expect(parseFrenchHours("")).toBeNull();
    expect(parseFrenchHours("non précisé")).toBeNull();
  });
});

describe("multi-document identification & reconciliation (Cases A–F)", () => {
  it("Cas A : reconstruit un module présent dans les 3 documents avec zéros initiaux différents et provenance par champ", () => {
    const result = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [
        makeSource("pdm", "0702304 PE.pdf", [
          textEl(
            "DEUXIÈME PARTIE : OBJECTIFS ET STANDARDS\nMODULE N°01 : ANALYSER LA FONCTION DE TRAVAIL\nDurée : 30 h",
            "page 11",
          ),
          tableEl(
            [
              ["OBJECTIFS", "STANDARDS"],
              ["Énoncé de la compétence", "Contexte de réalisation"],
              ["Analyser la fonction de travail.", "À partir d'un poste informatique."],
              ["Éléments de la compétence", "Critères de performance"],
              [
                "1- Caractériser la fonction de travail.",
                "1.1- Caractérisation juste de la fonction de travail.",
              ],
            ],
            "page 11 table 1",
          ),
        ]),
        makeSource("guide_pedagogique", "0702304 GP.pdf", [
          textEl(
            "MODULE N°1\nTITRE :\nMétier et formation\nDurée : 30 heures\nCOMPÉTENCE :\nAnalyser la fonction de travail.",
            "page 18",
          ),
          textEl(
            "Module N° 01 Code : EL-02-2001\nTitre : Métier et formation Durée : 30 heures\nEnoncé de compétence : Analyser la fonction de travail.",
            "page 20",
          ),
        ]),
        makeSource("guide_evaluation", "GE-MSI-VF Aout 03.pdf", [
          textEl(
            "ANALYSE DU PROGRAMME (OBJECTIF DECOMPORTEMENT)\nTitre du programme : BTP Maintenance Code : EL-02.2001\nModule N° 01 : Métier et formation. Durée de l’évaluation : 2 h\nÉnoncée de la compétence : Analyser la fonction de travail.",
            "page 13",
          ),
          textEl(
            "TABLEAU DE SPECIFICATION – EPREUVE PRATIQUE\nModule N° 01 Durée de l’évaluation : 2 h",
            "page 15",
          ),
        ]),
      ],
    });

    expect(result.proposal.modules).toHaveLength(1);
    const mod = result.proposal.modules[0]!;
    expect(mod.moduleNumber?.value).toBe("01");
    expect(mod.normalizedModuleNumber).toBe("1");
    expect(mod.reconciliationStatus).toBe("confirmed");
    expect(mod.sourceCoverage).toEqual(["pdm", "guide_pedagogique", "guide_evaluation"]);
    expect(mod.plannedHours?.value).toBe(30);
    expect(mod.plannedHours?.references).toEqual([
      { documentId: PDM_DOC, documentVersionId: PDM_VER, location: "page 11" },
      { documentId: GP_DOC, documentVersionId: GP_VER, location: "page 18" },
      { documentId: GP_DOC, documentVersionId: GP_VER, location: "page 20" },
    ]);
    // La durée d'évaluation du GE reste strictement distincte des heures du module.
    expect(mod.evaluationDurationHours).toEqual({
      value: 2,
      references: [{ documentId: GE_DOC, documentVersionId: GE_VER, location: "page 13" }],
    });
    expect(mod.objectives).toHaveLength(1);
    expect(mod.objectives[0]?.references[0]).toEqual({
      documentId: PDM_DOC,
      documentVersionId: PDM_VER,
      location: "page 11 table 1",
    });
    // Les occurrences brutes par source sont conservées distinctement du module logique.
    expect(result.proposal.moduleOccurrences).toHaveLength(5);
    expect(result.proposal.conflicts).toEqual([]);

    const report = validateCurriculumProposal(result.proposal);
    expect(report.issues).toEqual([]);
    expect(canApproveCurriculum(report)).toBe(true);
  });

  it("gère les numéros alphanumériques et garde les identifiants distincts séparés", () => {
    const result = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [
        makeSource("pdm", "PDM.pdf", [
          textEl("Module M01 : Bases matérielles\nDurée : 20 h", "page 1"),
          textEl("Module A01 : Sécurité atelier\nDurée : 15 h", "page 2"),
          textEl("Module 1A : Câblage cuivre\nDurée : 10 h", "page 3"),
          textEl("Module 1B : Câblage fibre\nDurée : 12 h", "page 4"),
        ]),
        makeSource("guide_pedagogique", "GP.pdf", [
          textEl("Module M1 : Bases matérielles\nDurée : 20 heures", "page 5"),
        ]),
        makeSource("guide_evaluation", "GE.pdf", [
          textEl(
            "ANALYSE DU PROGRAMME\nModule N° M01 : Bases matérielles. Durée de l’évaluation : 1 h",
            "page 7",
          ),
        ]),
      ],
    });

    expect(result.proposal.modules.map((m) => m.normalizedModuleNumber)).toEqual([
      "1A",
      "1B",
      "A1",
      "M1",
    ]);
    const m1 = result.proposal.modules.find((m) => m.normalizedModuleNumber === "M1")!;
    expect(m1.reconciliationStatus).toBe("confirmed");
    expect(m1.sourceCoverage).toEqual(["pdm", "guide_pedagogique", "guide_evaluation"]);
  });

  it("Cas B : signale Source manquante sans bloquer l'approbation quand un module manque dans un document", () => {
    const result = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [
        makeSource("pdm", "PDM.pdf", [
          textEl("MODULE N°01 : Réseaux locaux\nDurée : 40 h", "page 1"),
          textEl("MODULE N°02 : Sécurité poste\nDurée : 30 h", "page 2"),
        ]),
        makeSource("guide_pedagogique", "GP.pdf", [
          textEl("Module 1 : Réseaux locaux\nDurée : 40 heures", "page 3"),
          textEl("Module 2 : Sécurité poste\nDurée : 30 heures", "page 4"),
        ]),
        makeSource("guide_evaluation", "GE.pdf", [
          textEl(
            "ANALYSE DU PROGRAMME\nModule N° 01 : Réseaux locaux. Durée de l’évaluation : 2 h",
            "page 5",
          ),
        ]),
      ],
    });

    expect(result.proposal.modules).toHaveLength(2);
    expect(result.proposal.modules[0]?.reconciliationStatus).toBe("confirmed");
    expect(result.proposal.modules[1]?.reconciliationStatus).toBe("missing_source");
    expect(result.proposal.modules[1]?.sourceCoverage).toEqual(["pdm", "guide_pedagogique"]);
    expect(
      result.warnings.some(
        (w) =>
          w.code === "missing_module_source" &&
          w.severity === "warning" &&
          w.fieldPath === "modules[1].sourceCoverage",
      ),
    ).toBe(true);

    const report = validateCurriculumProposal(result.proposal);
    expect(canApproveCurriculum(report)).toBe(true);
  });

  it("Cas C : expose un conflit bloquant pour un même numéro avec des titres ou durées contradictoires sans choisir silencieusement", () => {
    const result = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [
        makeSource("pdm", "PDM.pdf", [
          textEl("MODULE N°01 : Électricité de base\nDurée : 75 h", "page 1"),
        ]),
        makeSource("guide_pedagogique", "GP.pdf", [
          textEl("Module N° 01 : Administration Linux\nDurée : 90 heures", "page 4"),
        ]),
        makeSource("guide_evaluation", "GE.pdf", []),
      ],
    });

    expect(result.proposal.modules).toHaveLength(1);
    const mod = result.proposal.modules[0]!;
    expect(mod.reconciliationStatus).toBe("conflict");
    // Durée non choisie silencieusement en cas de conflit (ne vaut ni 75, ni 90, ni 0).
    expect(mod.plannedHours).toBeUndefined();
    expect(result.proposal.conflicts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fieldPath: "modules[0].title",
          values: [
            expect.objectContaining({ value: "Électricité de base" }),
            expect.objectContaining({ value: "Administration Linux" }),
          ],
        }),
        expect.objectContaining({
          fieldPath: "modules[0].plannedHours",
          values: [
            expect.objectContaining({ value: "75" }),
            expect.objectContaining({ value: "90" }),
          ],
        }),
      ]),
    );

    const report = validateCurriculumProposal(result.proposal);
    expect(report.issues.filter((i) => i.code === "unresolved_conflict")).toHaveLength(2);
    expect(canApproveCurriculum(report)).toBe(false);
  });

  it("Cas D : ne fusionne pas deux modules portant le même titre sous des numéros différents et bloque l'approbation", () => {
    const result = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [
        makeSource("pdm", "PDM.pdf", [
          textEl("MODULE N°02 : Électricité de base\nDurée : 90 h", "page 12"),
        ]),
        makeSource("guide_pedagogique", "GP.pdf", [
          textEl("Module N° 03 : Électricité de base\nDurée : 90 heures", "page 25"),
        ]),
        makeSource("guide_evaluation", "GE.pdf", []),
      ],
    });

    expect(result.proposal.modules).toHaveLength(2);
    expect(result.proposal.modules.map((m) => m.normalizedModuleNumber)).toEqual(["2", "3"]);
    expect(result.proposal.modules[0]?.reconciliationStatus).toBe("conflict");
    expect(result.proposal.modules[1]?.reconciliationStatus).toBe("conflict");

    const report = validateCurriculumProposal(result.proposal);
    expect(
      report.issues.some(
        (issue) =>
          issue.code === "module_title_collision" &&
          issue.severity === "blocking" &&
          issue.competingReferences.length === 2,
      ),
    ).toBe(true);
    expect(canApproveCurriculum(report)).toBe(false);
  });

  it("Cas E : préserve un module sans numéro identifiable comme occurrence non rattachée bloquante sans inventer de numéro", () => {
    const result = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [
        makeSource("pdm", "PDM.pdf", [
          textEl("MODULE N°01 : Métier et formation\nDurée : 30 h", "page 11"),
          textEl("MODULE N° : ??? : Maintenance imprimantes laser\nDurée : 45 h", "page 19"),
        ]),
        makeSource("guide_pedagogique", "GP.pdf", []),
        makeSource("guide_evaluation", "GE.pdf", []),
      ],
    });

    expect(result.proposal.modules).toHaveLength(1);
    expect(result.proposal.unassignedOccurrences).toHaveLength(1);
    const unassigned = result.proposal.unassignedOccurrences[0]!;
    expect(unassigned.rawModuleNumber).toBeUndefined();
    expect(unassigned.normalizedModuleNumber).toBeUndefined();
    expect(unassigned.rawTitle).toBe("Maintenance imprimantes laser");
    expect(unassigned.plannedHours).toBe(45);
    expect(unassigned.reference).toEqual({
      documentId: PDM_DOC,
      documentVersionId: PDM_VER,
      location: "page 19",
    });

    const report = validateCurriculumProposal(result.proposal);
    expect(
      report.issues.some(
        (issue) =>
          issue.code === "unidentified_module_number" &&
          issue.severity === "blocking" &&
          issue.fieldPath === "unassignedOccurrences[0]",
      ),
    ).toBe(true);
    expect(canApproveCurriculum(report)).toBe(false);
  });

  it("Cas F & fixtures réelles ATFP : distingue sections complémentaires GP/GE des doublons réels (GE M05 p.51/58 et GP M15 75h vs 90h)", () => {
    // Extraits représentatifs issus des documents officiels réels 0702304 PE, 0702304 GP et GE-MSI-VF Aout 03.
    const result = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [
        makeSource("pdm", "0702304 PE.pdf", [
          textEl(
            "SOMMAIRE\nMODULE N°05 : ANALYSER DES CIRCUITS INTEGRES ANALOGIQUES..........17\nMODULE N°15 : UTILISER DES OUTILS.........................................32",
            "page 4",
          ),
          textEl(
            "DEUXIÈME PARTIE : OBJECTIFS ET STANDARDS\nMODULE N°05 : ANALYSER DES CIRCUITS INTÉGRÉS\nANALOGIQUES.\nDurée : 90h",
            "page 17",
          ),
          textEl(
            "MODULE N°15 : UTILISER DES OUTILS, DES ÉQUIPEMENTS ET DES INSTRUMENTS DE MESURE.\nDurée : 75 h",
            "page 31",
          ),
        ]),
        makeSource("guide_pedagogique", "0702304 GP.pdf", [
          textEl(
            "SUGGESTIONS PÉDAGOGIQUE PAR MODULE\nModule 01 : Métier et formation\nModule 02 : Electricité de base\nModule 05 : Electronique Analogique\nModule 15 : Mini projet",
            "page 17",
          ),
          textEl(
            "MODULE N° :05\nTITRE :\nÉlectronique Analogiques\nDurée : 90heures Théorie : 30% 27 h\nCode : EL-02-2001\nCOMPÉTENCE :\nAnalyser des circuits intégrés analogiques.",
            "page 46",
          ),
          textEl(
            "MODULE N° :15\nTITRE :\nMini projet\nDurée : 75 heures Théorie : 0% 0 h\nCode : EL-02-2001\nCOMPÉTENCE :\nUtiliser les outils, les équipements et les instruments de mesure.",
            "page 105",
          ),
          textEl(
            "Module N° 15 Code : EL-02-2001\nTitre : Mini projet. Durée : 90 heures\nEnoncé de compétence : Utiliser les outils, les équipements et les instruments de mesure.",
            "page 108",
          ),
          textEl("Voir module N° 11, 12, 17, 19 et 21.", "page 129"),
        ]),
        makeSource("guide_evaluation", "GE-MSI-VF Aout 03.pdf", [
          textEl(
            "L’analyse du programme ne se limite pas à une lecture des composantes de chaque objectif.",
            "page 9",
          ),
          textEl(
            "ANALYSE DU PROGRAMME (OBJECTIF DECOMPORTEMENT)\nTitre du programme : BTP Maintenance Code : EL-02.2001\nCompétence N° 05 Durée de l’évaluation : 7 h",
            "page 48",
          ),
          textEl(
            "TABLEAU DE SPECIFICATION – EPREUVE PRATIQUE\nCompétence N° 05 Durée de l’évaluation : 5 h",
            "page 51",
          ),
          // Fiche dupliquée réelle dans GE-MSI-VF Aout 03.pdf (module 06 étiqueté par erreur Compétence N° 05)
          textEl(
            "TABLEAU DE SPECIFICATION – EPREUVE PRATIQUE\nCompétence N° 05 Durée de l’évaluation : 5 h",
            "page 58",
          ),
          textEl(
            "P* : Épreuve pratique C : Épreuve de connaissances pratiques (évaluation théorique) Compétence : N°02",
            "page 82",
          ),
          textEl(
            "ANALYSE DU PROGRAMME (OBJECTIF DECOMPORTEMENT)\nCompétence N° 15 : Mini projet. Durée de l’évaluation : 4.5 h",
            "page 124",
          ),
          textEl(
            "TABLEAU DE SPECIFICATION – EPREUVE PRATIQUE\nModule N° 15 : Mini projet. Durée de l’évaluation : 4.5 h",
            "page 125",
          ),
        ]),
      ],
    });

    // Ni le sommaire, ni la liste récapitulative GP p.17, ni le renvoi p.129, ni le pied de page GE p.82 ne créent de faux modules.
    expect(result.proposal.modules.map((m) => m.normalizedModuleNumber)).toEqual(["5", "15"]);
    expect(result.proposal.unassignedOccurrences).toEqual([]);

    const mod5 = result.proposal.modules[0]!;
    expect(mod5.reconciliationStatus).toBe("potential_duplicate");
    expect(mod5.plannedHours?.value).toBe(90);
    expect(mod5.evaluationDurationHours?.value).toBe(7);

    const mod15 = result.proposal.modules[1]!;
    expect(mod15.reconciliationStatus).toBe("conflict");
    expect(mod15.plannedHours).toBeUndefined(); // conflit 75 h vs 90 h non tranché
    expect(mod15.evaluationDurationHours?.value).toBe(4.5);

    const report = validateCurriculumProposal(result.proposal);
    expect(
      report.issues.some(
        (issue) =>
          issue.code === "duplicate_module_occurrence" &&
          issue.fieldPath === "modules[0].moduleNumber" &&
          issue.competingReferences.some((r) => r.location === "page 51") &&
          issue.competingReferences.some((r) => r.location === "page 58"),
      ),
    ).toBe(true);
    expect(
      report.issues.some(
        (issue) =>
          issue.code === "unresolved_conflict" &&
          issue.fieldPath === "modules[1].plannedHours" &&
          issue.competingReferences.some((r) => r.location === "page 31") &&
          issue.competingReferences.some((r) => r.location === "page 108"),
      ),
    ).toBe(true);
    expect(canApproveCurriculum(report)).toBe(false);
  });

  it("ne traite jamais une durée de module absente comme zéro", () => {
    const result = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [
        makeSource("pdm", "PDM.pdf", [textEl("MODULE N°01 : Sécurité industrielle", "page 1")]),
        makeSource("guide_pedagogique", "GP.pdf", []),
        makeSource("guide_evaluation", "GE.pdf", []),
      ],
    });

    expect(result.proposal.modules).toHaveLength(1);
    expect(result.proposal.modules[0]?.plannedHours).toBeUndefined();
    const report = validateCurriculumProposal(result.proposal);
    expect(report.issues.some((issue) => issue.code === "missing_reference")).toBe(false);
  });

  it("filtre l'extraction, les compétences et les signalements sur le module ciblé de la matière (ex. Module 17)", () => {
    const geSource = makeSource("guide_evaluation", "GE-MSI-VF Aout 03.pdf", [
      textEl(
        "ANALYSE DU PROGRAMME (OBJECTIF DECOMPORTEMENT)\nCompétence N° 15 : Mini projet. Durée de l’évaluation : 4.5 h",
        "page 124",
      ),
      textEl(
        "ANALYSE DU PROGRAMME (OBJECTIF DECOMPORTEMENT)\nCompétence N° 16 Durée de l’évaluation : 3 h",
        "page 131",
      ),
      textEl(
        "ANALYSE DU PROGRAMME (OBJECTIF DECOMPORTEMENT)\nCompétence N° 17 Durée de l’évaluation : 6 h\nÉnoncée de la compétence : Réaliser des activités de dépannage des systèmes informatiques.",
        "page 137",
      ),
      textEl(
        "TABLEAU DE SPECIFICATION – EPREUVE PRATIQUE\nCompétence N° 17 Durée de l’évaluation : 4 h",
        "page 139",
      ),
      textEl(
        "ANALYSE DU PROGRAMME (OBJECTIF DECOMPORTEMENT)\nCompétence N° 18 Durée de l’évaluation : 6 h",
        "page 145",
      ),
    ]);
    geSource.document.page_count = 171;
    geSource.document.warnings = [
      // Page vide dans Module 16 (page 132) et Module 20 (page 160) — hors Module 17 (137-144)
      { code: "empty_page", severity: "blocking", message: "Page vide", location: "page 132" },
      { code: "empty_page", severity: "blocking", message: "Page vide", location: "page 160" },
    ];

    const sources: ParsedSource[] = [
      makeSource("pdm", "0702304 PE.pdf", [
        textEl("MODULE N°15 : UTILISER DES OUTILS\nDurée : 75 h", "page 31"),
        textEl("MODULE N°16 : PROGRAMMATION\nDurée : 90 h", "page 32"),
        textEl(
          "MODULE N°17 : RÉALISER DES ACTIVITÉS DE DÉPANNAGE DES SYSTÈMES INFORMATIQUES.\nDurée : 150 h",
          "page 33",
        ),
        textEl("MODULE N°18 : DÉPANNER LA BUREAUTIQUE\nDurée : 120 h", "page 35"),
      ]),
      makeSource("guide_pedagogique", "0702304 GP.pdf", [
        // Conflit 75h vs 90h sur Module 15 (ne doit PAS polluer Module 17)
        textEl(
          "MODULE N° :15\nTITRE :\nMini projet\nDurée : 75 heures\nCOMPÉTENCE :\nUtiliser des outils",
          "page 105",
        ),
        textEl(
          "Module N° 15 Code : EL-02-2001\nTitre : Mini projet. Durée : 90 heures\nEnoncé de compétence : Utiliser des outils",
          "page 108",
        ),
        textEl(
          "MODULE N° :17\nTITRE :\nMaintenance Hard des PC et périphériques\nDurée : 150 heures\nCOMPÉTENCE :\nRéaliser des activités de dépannage des systèmes informatiques.",
          "page 113",
        ),
        textEl(
          "Module N° 17 Code : EL-02-2001\nTitre : Maintenance Hard des PC et périphériques. Durée : 150 heures\nEnoncé de compétence : Réaliser des activités de dépannage des systèmes informatiques.",
          "page 116",
        ),
      ]),
      geSource,
    ];

    // 1. Cible = Module 17 : seul M17 est extrait, 0 conflit M15, 0 empty_page hors plage -> approuvable !
    const m17 = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources,
      targetModuleNumber: "17",
    });
    expect(m17.proposal.targetModuleNumber).toBe("17");
    expect(m17.proposal.modules).toHaveLength(1);
    expect(m17.proposal.modules[0]?.moduleNumber?.value).toBe("17");
    expect(m17.proposal.modules[0]?.plannedHours?.value).toBe(150);
    expect(m17.proposal.modules[0]?.reconciliationStatus).toBe("confirmed");
    expect(m17.proposal.conflicts).toEqual([]);
    expect(m17.warnings).toEqual([]);
    const m17Report = validateCurriculumProposal(m17.proposal);
    expect(m17Report.issues).toEqual([]);
    expect(canApproveCurriculum(m17Report)).toBe(true);

    // 2. Cible = Module 16 : la page vide 132 est DANS la plage de M16 (131-136) -> reste bloquante !
    const m16 = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources,
      targetModuleNumber: "16",
    });
    expect(
      m16.warnings.some((w) => w.code === "empty_page" && w.fieldPath.endsWith("page 132")),
    ).toBe(true);
    expect(
      m16.warnings.some((w) => w.code === "empty_page" && w.fieldPath.endsWith("page 160")),
    ).toBe(false);

    // 3. Cible = Module 99 inexistant : blocage target_module_not_found, rien d'inventé !
    const m99 = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources,
      targetModuleNumber: "99",
    });
    expect(m99.proposal.modules).toEqual([]);
    const m99Report = validateCurriculumProposal(m99.proposal);
    expect(
      m99Report.issues.some(
        (i) => i.code === "target_module_not_found" && i.severity === "blocking",
      ),
    ).toBe(true);
    expect(canApproveCurriculum(m99Report)).toBe(false);
  });

  it("préserve les signalements sur une page partagée, évite le débordement sur la page suivante et bloque la fuite de table", () => {
    // 1. M17 occupe p.33–34 et M18 débute sur la MÊME page 34 : un blocage sur p.34 ne doit jamais être ignoré
    const pdmSharedEnd = makeSource("pdm", "0702304 PE.pdf", [
      textEl("MODULE N°17 : Maintenance PC\nDurée : 150 h", "page 33"),
      textEl(
        "Suite du module 17 en haut de page.\nMODULE N°18 : Bureautique\nDurée : 120 h",
        "page 34",
      ),
      tableEl(
        [["1- Critère partagé", "1.1- Ne doit pas fuiter sans coordonnées"]],
        "page 34 table 1",
      ),
    ]);
    pdmSharedEnd.document.page_count = 35;
    pdmSharedEnd.document.warnings = [
      {
        code: "malformed_page",
        severity: "blocking",
        message: "Page partagée illisible",
        location: "page 34",
      },
    ];

    const sharedRes = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [
        pdmSharedEnd,
        makeSource("guide_pedagogique", "GP.pdf", [
          textEl("MODULE N° :17\nTITRE :\nMaintenance PC\nDurée : 150 heures", "page 10"),
        ]),
        makeSource("guide_evaluation", "GE.pdf", [
          textEl("ANALYSE DU PROGRAMME\nCompétence N° 17 Durée de l’évaluation : 6 h", "page 20"),
        ]),
      ],
      targetModuleNumber: "17",
    });
    expect(
      sharedRes.warnings.some(
        (w) => w.code === "malformed_page" && w.fieldPath.endsWith("page 34"),
      ),
    ).toBe(true);
    // La table sur la page partagée 34 n'est pas injectée silencieusement dans M18 ni M17
    expect(sharedRes.proposal.modules[0]?.objectives).toEqual([]);
    expect(sharedRes.proposal.evaluationCriteria).toEqual([]);

    // 2. M17 et M18 débutent tous deux en page 1 ; page 2 scannée appartient à M18 -> ne fuit pas dans M17
    const pdmSameStart = makeSource("pdm", "PDM.pdf", [
      textEl(
        "MODULE N°17 : Maintenance PC\nDurée : 150 h\nMODULE N°18 : Bureautique\nDurée : 120 h",
        "page 1",
      ),
      textEl("Suite détaillée M18\nLigne 2\nLigne 3\nLigne 4", "page 2"),
      textEl("MODULE N°19 : Assistance\nDurée : 30 h", "page 3"),
    ]);
    pdmSameStart.document.page_count = 3;
    pdmSameStart.document.warnings = [
      {
        code: "empty_or_scanned_page",
        severity: "blocking",
        message: "Page 2 scannée (M18)",
        location: "page 2",
      },
    ];
    const sameStartRes = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [
        pdmSameStart,
        makeSource("guide_pedagogique", "GP.pdf", [
          textEl("MODULE N° :17\nTITRE :\nMaintenance PC\nDurée : 150 heures", "page 1"),
        ]),
        makeSource("guide_evaluation", "GE.pdf", [
          textEl("ANALYSE DU PROGRAMME\nCompétence N° 17 Durée de l’évaluation : 6 h", "page 1"),
        ]),
      ],
      targetModuleNumber: "17",
    });
    expect(sameStartRes.warnings).toEqual([]);

    // 3. Une table sur une page où M16 se termine puis M17 commence ne fuit PAS dans M17
    const pdmTableGuard = makeSource("pdm", "PDM.pdf", [
      textEl("MODULE N°16 : Programmation\nDurée : 90 h", "page 1"),
      textEl("Fin du module 16\nMODULE N°17 : Maintenance PC\nDurée : 150 h", "page 2"),
      tableEl([["1- Élément du module 16", "1.1- Critère du module 16"]], "page 2 table 1"),
    ]);
    const guardRes = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [pdmTableGuard],
      targetModuleNumber: "17",
    });
    expect(guardRes.proposal.modules[0]?.objectives).toEqual([]);
    expect(guardRes.proposal.evaluationCriteria).toEqual([]);
    expect(guardRes.proposal.unmappedLocations).toContain("page 2 table 1");
  });

  it("émet missing_module_source en mode ciblé et échoue fermé sur un targetModuleNumber non normalisable", () => {
    const pdm = makeSource("pdm", "PDM.pdf", [
      textEl("MODULE N°17 : Maintenance PC\nDurée : 150 h", "page 1"),
    ]);
    const gp = makeSource("guide_pedagogique", "GP.pdf", [
      textEl("MODULE N° :17\nTITRE :\nMaintenance PC\nDurée : 150 heures", "page 1"),
    ]);
    const geWithout17 = makeSource("guide_evaluation", "GE.pdf", [
      textEl("ANALYSE DU PROGRAMME\nCompétence N° 16 Durée de l’évaluation : 3 h", "page 1"),
    ]);

    const twoDocs = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [pdm, gp, geWithout17],
      targetModuleNumber: "17",
    });
    expect(twoDocs.proposal.modules[0]?.sourceCoverage).toEqual(["pdm", "guide_pedagogique"]);
    expect(twoDocs.proposal.modules[0]?.reconciliationStatus).toBe("missing_source");
    expect(
      twoDocs.warnings.some(
        (w) =>
          w.code === "missing_module_source" &&
          w.severity === "warning" &&
          w.fieldPath === "modules[0].sourceCoverage",
      ),
    ).toBe(true);

    // Code programme ("EL-02-2001") ou texte non normalisable ne doit JAMAIS déclencher une extraction complète
    const invalidTarget = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [pdm, gp, geWithout17],
      targetModuleNumber: "EL-02-2001",
    });
    expect(invalidTarget.proposal.modules).toEqual([]);
    const invalidReport = validateCurriculumProposal(invalidTarget.proposal);
    expect(
      invalidReport.issues.some(
        (i) => i.code === "target_module_not_found" && i.severity === "blocking",
      ),
    ).toBe(true);
    expect(canApproveCurriculum(invalidReport)).toBe(false);
  });

  it("n'extrait pas les en-têtes OBJECTIFS comme objectifs et extrait les critères sans ponctuation finale (7.1, 1.1.1)", () => {
    const res = buildCurriculumProposal({
      subjectId: SUBJECT_ID,
      sources: [
        makeSource("pdm", "PE.pdf", [
          textEl("MODULE N°17 : DÉPANNER LES PC.\nDurée : 150 h\nOBJECTIFS STANDARDS", "page 33"),
          tableEl(
            [
              ["Éléments de la compétence", "Critères de performance"],
              ["7- Rédiger un rapport technique.", "7.1 Rédaction concise et claire du rapport"],
            ],
            "page 34 table 1",
          ),
        ]),
        makeSource("guide_pedagogique", "GP.pdf", [
          textEl(
            "MODULE N° :17\nTITRE :\nMaintenance Hard\nDurée : 150 heures\nOBJECTIF OPÉRATIONNEL DE PREMIER NIVEAU\nCOMPÉTENCE :\nDépanner les systèmes informatiques\net leurs périphériques.\nPRÉSENTATION :\nModule avancé.",
            "page 113",
          ),
        ]),
        makeSource("guide_evaluation", "GE.pdf", [
          textEl(
            'TABLEAU DE SPECIFICATION – EPREUVE PRATIQUE\nCompétence N° 17 Durée de l’évaluation : 4 h\nÉnoncée de la compétence : Dépanner les systèmes informatiques et leurs périphériques.\n"Objets d\'évaluation " Pond. "Elements-critéres " Pond.',
            "page 139",
          ),
          tableEl(
            [["1.1 Vérifier l'appareil.\n1.1.1 Mise en marche soignée."]],
            "page 139 table 1",
          ),
        ]),
      ],
      targetModuleNumber: "17",
    });

    const mod = res.proposal.modules[0]!;
    expect(mod.objectives.map((o) => o.value)).toEqual(["7. Rédiger un rapport technique."]);
    expect(res.proposal.evaluationCriteria.map((c) => c.code.value)).toEqual([
      "M17-7.1",
      "M17-1.1",
      "M17-1.1.1",
    ]);
    const gpOcc = res.proposal.moduleOccurrences.find(
      (o) => o.sourceCategory === "guide_pedagogique",
    );
    expect(gpOcc?.competencyStatement).toBe(
      "Dépanner les systèmes informatiques et leurs périphériques.",
    );
    const geOcc = res.proposal.moduleOccurrences.find(
      (o) => o.sourceCategory === "guide_evaluation",
    );
    expect(geOcc?.competencyStatement).toBe(
      "Dépanner les systèmes informatiques et leurs périphériques.",
    );
  });
});
