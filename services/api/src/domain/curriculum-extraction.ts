import {
  CURRICULUM_ISSUE_MESSAGES,
  type CurriculumIssue,
  type CurriculumProposal,
  type ParsedDocument,
  type ProvenanceReference,
} from "@ipa/contracts";

export interface ParsedSource {
  documentId: string;
  documentVersionId: string;
  document: ParsedDocument;
}

interface ValuedReference {
  value: string;
  references: ProvenanceReference[];
}

function textValue(value: string, reference: ProvenanceReference): ValuedReference {
  return { value, references: [reference] };
}

function warning(
  code: "unmapped_content" | "empty_or_scanned_page" | "malformed_page",
  fieldPath: string,
  references: ProvenanceReference[] = [],
): CurriculumIssue {
  return {
    code,
    severity: "warning",
    fieldPath,
    message: CURRICULUM_ISSUE_MESSAGES[code],
    references,
    competingReferences: [],
  };
}

/** Deterministic proposal builder — no model call, every value keeps its source location. */
export function buildCurriculumProposal(input: { subjectId: string; sources: ParsedSource[] }): {
  proposal: CurriculumProposal;
  warnings: CurriculumIssue[];
} {
  const modules: CurriculumProposal["modules"] = [];
  const sequences: CurriculumProposal["sequences"] = [];
  const competencies: CurriculumProposal["competencies"] = [];
  const criteria: CurriculumProposal["evaluationCriteria"] = [];
  const warnings: CurriculumIssue[] = [];
  let currentModuleCode: ValuedReference | undefined;
  let currentSequenceTitle: ValuedReference | undefined;
  const unmappedLocations: string[] = [];

  for (const source of input.sources) {
    for (const warningFromParser of source.document.warnings) {
      const code =
        warningFromParser.code === "empty_or_scanned_page"
          ? "empty_or_scanned_page"
          : "malformed_page";
      warnings.push(warning(code, warningFromParser.location ?? source.documentVersionId));
    }

    for (const element of source.document.elements) {
      const reference: ProvenanceReference = {
        documentId: source.documentId,
        documentVersionId: source.documentVersionId,
        location: element.location,
      };
      const lines =
        element.kind === "table"
          ? (element.table ?? []).map((row) => row.join(" "))
          : [element.text];

      for (const line of lines) {
        const text = line.trim();
        if (!text) continue;
        const module = /^module\s*\d*\s*:?\s*(.+)$/i.exec(text);
        const sequence = /^s[ée]quence\s*\d*\s*:?\s*(.+)$/i.exec(text);
        const seance = /^s[ée]ance\s*\d*\s*:?\s*(.+)$/i.exec(text);
        const objective = /^objectif\s*:?\s*(.+)$/i.exec(text);
        const competency = /^(?:comp[ée]tence|code)\s*:?\s*([A-Z0-9][A-Z0-9._-]*)\s*(.*)$/i.exec(
          text,
        );
        const criterion = /^crit[èe]re\s*:?\s*([A-Z0-9][A-Z0-9._-]*)\s*(.*)$/i.exec(text);
        const duration = /^dur[ée]e\s*:?\s*(\d+(?:[.,]\d+)?)\s*(?:h|heures?)?/i.exec(text);

        if (module) {
          const label = text;
          currentModuleCode = textValue(label, reference);
          const hours = /(\d+(?:[.,]\d+)?)\s*(?:h|heures?)/i.exec(text);
          modules.push({
            code: currentModuleCode,
            title: textValue(label, reference),
            plannedHours: {
              value: hours ? Number(hours[1]?.replace(",", ".") ?? 0) : 0,
              references: hours ? [reference] : [],
            },
          });
        } else if (sequence) {
          currentSequenceTitle = textValue(text, reference);
          if (currentModuleCode) {
            sequences.push({
              code: { ...currentSequenceTitle },
              moduleCode: { ...currentModuleCode },
              title: { ...currentSequenceTitle },
              plannedHours: { value: 0, references: [] },
              objectives: [],
              competencyCodes: [],
              seances: [],
            });
          } else {
            warnings.push(warning("unmapped_content", element.location, [reference]));
          }
        } else if (duration && currentModuleCode) {
          const latestModule = modules.at(-1);
          if (latestModule) {
            latestModule.plannedHours = {
              value: Number(duration[1]?.replace(",", ".") ?? 0),
              references: [reference],
            };
          }
        } else if (seance && currentSequenceTitle) {
          const latestSequence = sequences.at(-1);
          latestSequence?.seances.push({
            title: textValue(seance[1]?.trim() ?? text, reference),
            plannedMinutes: { value: 0, references: [] },
          });
        } else if (objective && currentSequenceTitle) {
          sequences.at(-1)?.objectives.push(textValue(objective[1]?.trim() ?? text, reference));
        } else if (competency) {
          const code = competency[1] ?? text;
          competencies.push({
            code: textValue(code, reference),
            description: textValue(competency[2]?.trim() || code, reference),
            origin: "official",
          });
          sequences.at(-1)?.competencyCodes.push(textValue(code, reference));
        } else if (criterion) {
          const code = criterion[1] ?? text;
          criteria.push({
            code: textValue(code, reference),
            description: textValue(criterion[2]?.trim() || code, reference),
          });
        } else {
          unmappedLocations.push(element.location);
        }
      }
    }
  }

  for (const location of unmappedLocations) {
    warnings.push(warning("unmapped_content", location));
  }

  return {
    proposal: {
      subjectId: input.subjectId,
      modules,
      sequences,
      competencies,
      evaluationCriteria: criteria,
      conflicts: [],
      unmappedLocations,
    },
    warnings,
  };
}
