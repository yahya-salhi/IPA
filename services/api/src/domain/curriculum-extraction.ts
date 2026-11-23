import {
  CURRICULUM_ISSUE_MESSAGES,
  SOURCE_CATEGORIES,
  type CurriculumIssue,
  type CurriculumIssueCode,
  type CurriculumProposal,
  type ExtractedConflict,
  type ParsedDocument,
  type ProvenanceReference,
  type SourceCategory,
} from "@ipa/contracts";

export interface ParsedSource {
  documentId: string;
  documentVersionId: string;
  filename: string;
  category: SourceCategory;
  document: ParsedDocument;
}

interface ValuedReference {
  value: string;
  references: ProvenanceReference[];
}

interface ConflictCandidate {
  value: string;
  reference: ProvenanceReference;
  fieldPath: string;
}

function textValue(value: string, reference: ProvenanceReference): ValuedReference {
  return { value, references: [reference] };
}

function issue(
  code: CurriculumIssueCode,
  fieldPath: string,
  severity: "blocking" | "warning",
  references: ProvenanceReference[] = [],
  competingReferences: ProvenanceReference[] = [],
): CurriculumIssue {
  return {
    code,
    severity,
    fieldPath,
    message: CURRICULUM_ISSUE_MESSAGES[code],
    references,
    competingReferences,
  };
}

function locationLabel(source: ParsedSource, location: string): string {
  return `${source.filename}:${location}`;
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
  const conflicts: ExtractedConflict[] = [];
  const candidates = new Map<string, ConflictCandidate[]>();
  const unmappedLocations: string[] = [];
  const totalHourCandidates: Array<{ value: number; reference: ProvenanceReference }> = [];
  let currentModuleCode: ValuedReference | undefined;
  let currentSequenceTitle: ValuedReference | undefined;

  function recordCandidate(
    key: string,
    value: string,
    reference: ProvenanceReference,
    fieldPath: string,
  ): void {
    const existing = candidates.get(key) ?? [];
    existing.push({ value, reference, fieldPath });
    candidates.set(key, existing);
  }

  for (const category of SOURCE_CATEGORIES) {
    if (!input.sources.some((source) => source.category === category)) {
      warnings.push(issue("missing_source_category", `sources.${category}`, "blocking"));
    }
  }

  for (const source of input.sources) {
    for (const parserWarning of source.document.warnings) {
      const location = parserWarning.location ?? source.documentVersionId;
      const reference: ProvenanceReference = {
        documentId: source.documentId,
        documentVersionId: source.documentVersionId,
        location,
      };
      warnings.push(
        issue(parserWarning.code, locationLabel(source, location), parserWarning.severity, [
          reference,
        ]),
      );
    }

    for (const element of source.document.elements) {
      const reference: ProvenanceReference = {
        documentId: source.documentId,
        documentVersionId: source.documentVersionId,
        location: element.location,
      };
      const label = locationLabel(source, element.location);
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
        const totalDuration =
          /^(?:(?:dur[ée]e|volume\s+horaire|masse\s+horaire)\s+(?:totale?|globale?|du\s+programme|officielle?)|total(?:\s+(?:horaire|heures?|du\s+programme))?)\s*:?\s*(\d+(?:[.,]\d+)?)\s*(?:h|heures?)?$/i.exec(
            text,
          );
        const duration = /^dur[ée]e\s*:?\s*(\d+(?:[.,]\d+)?)\s*(?:h|heures?)?/i.exec(text);

        if (totalDuration) {
          const value = Number(totalDuration[1]?.replace(",", ".") ?? 0);
          if (Number.isFinite(value) && value > 0) {
            totalHourCandidates.push({ value, reference });
          }
        } else if (module) {
          const moduleLabel = text;
          currentModuleCode = textValue(moduleLabel, reference);
          const hours = /(\d+(?:[.,]\d+)?)\s*(?:h|heures?)/i.exec(text);
          const hoursValue = hours ? Number(hours[1]?.replace(",", ".") ?? 0) : 0;
          modules.push({
            code: currentModuleCode,
            title: textValue(moduleLabel, reference),
            plannedHours: {
              value: hoursValue,
              references: hours ? [reference] : [],
            },
          });
          if (hours) {
            recordCandidate(
              `module:${moduleLabel}:hours`,
              String(hoursValue),
              reference,
              `modules[${modules.length - 1}].plannedHours`,
            );
          }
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
            recordCandidate(
              `sequence:${text}:title`,
              text,
              reference,
              `sequences[${sequences.length - 1}].title`,
            );
          } else {
            warnings.push(issue("unmapped_content", label, "warning", [reference]));
          }
        } else if (duration && currentModuleCode) {
          const latestModule = modules.at(-1);
          if (latestModule) {
            const value = Number(duration[1]?.replace(",", ".") ?? 0);
            latestModule.plannedHours = { value, references: [reference] };
            recordCandidate(
              `module:${latestModule.code.value}:hours`,
              String(value),
              reference,
              `modules[${modules.length - 1}].plannedHours`,
            );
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
          const description = competency[2]?.trim() || code;
          competencies.push({
            code: textValue(code, reference),
            description: textValue(description, reference),
            origin: "official",
          });
          sequences.at(-1)?.competencyCodes.push(textValue(code, reference));
          recordCandidate(
            `competency:${code}:description`,
            description,
            reference,
            `competencies[${competencies.length - 1}].description`,
          );
        } else if (criterion) {
          const code = criterion[1] ?? text;
          criteria.push({
            code: textValue(code, reference),
            description: textValue(criterion[2]?.trim() || code, reference),
          });
        } else {
          unmappedLocations.push(element.location);
          warnings.push(issue("unmapped_content", label, "warning", [reference]));
        }
      }
    }
  }

  for (const values of candidates.values()) {
    const distinct = new Map(values.map((candidate) => [candidate.value, candidate]));
    if (distinct.size < 2) continue;
    const first = values[0];
    if (!first) continue;
    conflicts.push({
      fieldPath: first.fieldPath,
      values: [...distinct.values()].map((candidate) => ({
        value: candidate.value,
        reference: candidate.reference,
      })),
    });
  }

  let approvedTotalsHours: CurriculumProposal["approvedTotalsHours"];
  if (totalHourCandidates.length > 0) {
    const distinctTotals = new Map<number, { value: number; reference: ProvenanceReference }>();
    for (const candidate of totalHourCandidates) {
      if (!distinctTotals.has(candidate.value)) {
        distinctTotals.set(candidate.value, candidate);
      }
    }
    if (distinctTotals.size === 1) {
      const agreedValue = totalHourCandidates[0]!.value;
      approvedTotalsHours = {
        value: agreedValue,
        references: totalHourCandidates.map((candidate) => candidate.reference),
      };
    } else {
      conflicts.push({
        fieldPath: "approvedTotalsHours",
        values: [...distinctTotals.values()].map((candidate) => ({
          value: String(candidate.value),
          reference: candidate.reference,
        })),
      });
    }
  }

  return {
    proposal: {
      subjectId: input.subjectId,
      modules,
      sequences,
      competencies,
      evaluationCriteria: criteria,
      conflicts,
      unmappedLocations,
      ...(approvedTotalsHours ? { approvedTotalsHours } : {}),
    },
    warnings,
  };
}
