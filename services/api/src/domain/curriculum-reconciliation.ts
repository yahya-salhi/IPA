import {
  CURRICULUM_ISSUE_MESSAGES,
  SOURCE_CATEGORIES,
  type CurriculumIssue,
  type CurriculumIssueCode,
  type CurriculumProposal,
  type ExtractedConflict,
  type ModuleOccurrence,
  type ModuleProposal,
  type ModuleReconciliationStatus,
  type ProvenanceReference,
  type ReferencedText,
  type SourceCategory,
} from "@ipa/contracts";
import {
  cleanRawModuleNumber,
  compareNormalizedModuleNumbers,
  normalizeModuleNumber,
  normalizeTitleForComparison,
} from "./module-identity.js";
import type { ExtractedSourceData, RichModuleOccurrence } from "./source-occurrence-extractor.js";

type ParsedSourceWarning = ExtractedSourceData["source"]["document"]["warnings"][number];

interface PageRange {
  start: number;
  end: number;
}

function extractPageNumber(location: string | null | undefined): number | null {
  if (!location) return null;
  const match = /\bpage\s+(\d+)\b/i.exec(location);
  return match ? Number(match[1]) : null;
}

/**
 * Computes the page intervals occupied by `targetNorm` inside one parsed document,
 * bounded by the start page of the next occurrence belonging to a different module.
 */
function computeTargetModulePageRanges(
  entry: ExtractedSourceData,
  targetNorm: string,
): PageRange[] {
  const ranges: PageRange[] = [];
  const docMaxPage = Math.max(entry.source.document.page_count, 1);

  for (let i = 0; i < entry.occurrences.length; i++) {
    const rich = entry.occurrences[i]!;
    if (rich.occurrence.normalizedModuleNumber !== targetNorm) continue;

    const startPage = extractPageNumber(rich.occurrence.reference.location);
    if (startPage === null) continue;

    let nextOtherStart: number | null = null;
    for (let j = i + 1; j < entry.occurrences.length; j++) {
      const next = entry.occurrences[j]!;
      const nextNorm = next.occurrence.normalizedModuleNumber;
      const nextPage = extractPageNumber(next.occurrence.reference.location);
      if (nextNorm && nextNorm !== targetNorm && nextPage !== null && nextPage >= startPage) {
        nextOtherStart = nextPage;
        break;
      }
    }

    const explicitEnd = extractPageNumber(rich.occurrence.endLocation);
    let endPage: number;
    if (nextOtherStart === null) {
      endPage = Math.max(startPage, explicitEnd ?? docMaxPage);
    } else if (nextOtherStart === startPage) {
      // Another module starts on the exact same page: keep this shared page, never spill past it.
      endPage = startPage;
    } else if (explicitEnd !== null && explicitEnd >= nextOtherStart) {
      // Shared boundary page: target module extends onto the page where the next module begins.
      // Never silently ignore issues on a shared boundary page.
      endPage = nextOtherStart;
    } else {
      endPage = Math.max(startPage, nextOtherStart - 1);
    }
    ranges.push({ start: startPage, end: endPage });
  }

  return ranges;
}

function isLocationInRanges(
  location: string | null | undefined,
  ranges: readonly PageRange[],
): boolean {
  const page = extractPageNumber(location);
  if (page === null) return true;
  return ranges.some((range) => page >= range.start && page <= range.end);
}

/**
 * Filters a single parsed source's extracted data strictly to `targetNorm` when the
 * subject targets one official module (e.g. Module 17).
 */
function scopeExtractedSourceToModule(
  entry: ExtractedSourceData,
  targetNorm: string,
): {
  scopedEntry: ExtractedSourceData;
  scopedWarnings: ParsedSourceWarning[];
} {
  const matchingOccurrences = entry.occurrences.filter(
    (rich) => rich.occurrence.normalizedModuleNumber === targetNorm,
  );
  const hasOtherModules = entry.occurrences.some(
    (rich) =>
      rich.occurrence.normalizedModuleNumber !== undefined &&
      rich.occurrence.normalizedModuleNumber !== targetNorm,
  );
  const ranges = computeTargetModulePageRanges(entry, targetNorm);
  const foundInDoc = matchingOccurrences.length > 0;

  const relevantUnassigned = entry.occurrences.filter((rich) => {
    if (rich.occurrence.normalizedModuleNumber !== undefined) return false;
    if (!foundInDoc) return true;
    return ranges.length > 0 && isLocationInRanges(rich.occurrence.reference.location, ranges);
  });

  const scopedWarnings = entry.source.document.warnings.filter((warning) => {
    if (!foundInDoc) return true;
    if (ranges.length === 0) return true;
    return isLocationInRanges(warning.location, ranges);
  });

  const scopedUnmapped = foundInDoc
    ? entry.unmappedReferences.filter(
        (item) => ranges.length > 0 && isLocationInRanges(item.location, ranges),
      )
    : [];

  return {
    scopedEntry: {
      source: entry.source,
      occurrences: [...matchingOccurrences, ...relevantUnassigned],
      sequences: entry.sequences.filter((seq) => seq.normalizedModuleNumber === targetNorm),
      standaloneCompetencies: [],
      standaloneCriteria: [],
      totalHourCandidates: hasOtherModules ? [] : entry.totalHourCandidates,
      unmappedReferences: scopedUnmapped,
    },
    scopedWarnings,
  };
}

const CATEGORY_PRIORITY: Record<SourceCategory, number> = {
  pdm: 0,
  guide_pedagogique: 1,
  guide_evaluation: 2,
};

function makeIssue(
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

function dedupeReferences(refs: readonly ProvenanceReference[]): ProvenanceReference[] {
  const seen = new Set<string>();
  const unique: ProvenanceReference[] = [];
  for (const ref of refs) {
    const key = `${ref.documentId}:${ref.documentVersionId}:${ref.location}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(ref);
    }
  }
  return unique;
}

function sortByCategoryPriority(items: readonly RichModuleOccurrence[]): RichModuleOccurrence[] {
  return [...items].sort(
    (a, b) =>
      CATEGORY_PRIORITY[a.occurrence.sourceCategory] -
      CATEGORY_PRIORITY[b.occurrence.sourceCategory],
  );
}

/**
 * Reconciles per-source extracted module occurrences across PDM, Guide Pédagogique,
 * and Guide d'Évaluation into logical modules with per-field provenance, explicit
 * cross-document conflicts, Case E unassigned items, and Case F duplicate detection.
 */
export function reconcileExtractedSources(input: {
  subjectId: string;
  extractedSources: readonly ExtractedSourceData[];
  targetModuleNumber?: string | null;
}): {
  proposal: CurriculumProposal;
  issues: CurriculumIssue[];
} {
  const cleanedTargetModule = input.targetModuleNumber?.trim()
    ? (cleanRawModuleNumber(input.targetModuleNumber) ?? input.targetModuleNumber.trim())
    : undefined;
  const targetNorm = cleanedTargetModule ? normalizeModuleNumber(cleanedTargetModule) : null;

  // Fail closed when a non-empty targetModuleNumber cannot be normalized: never silently
  // fall back to full-programme extraction (let validateCurriculumProposal raise target_module_not_found).
  const scopedPairs = input.extractedSources.map((entry) => {
    if (cleanedTargetModule === undefined) {
      return { scopedEntry: entry, scopedWarnings: entry.source.document.warnings };
    }
    if (targetNorm === null) {
      return {
        scopedEntry: {
          source: entry.source,
          occurrences: [],
          sequences: [],
          standaloneCompetencies: [],
          standaloneCriteria: [],
          totalHourCandidates: [],
          unmappedReferences: [],
        },
        scopedWarnings: entry.source.document.warnings,
      };
    }
    return scopeExtractedSourceToModule(entry, targetNorm);
  });
  const workingSources = scopedPairs.map((pair) => pair.scopedEntry);

  const issues: CurriculumIssue[] = [];
  const conflicts: ExtractedConflict[] = [];
  const uploadedCategories = new Set<SourceCategory>(
    workingSources.map((entry) => entry.source.category),
  );
  // Compute populated categories BEFORE target-module scoping so missing_module_source is
  // properly raised when a targeted module is absent from a populated document category.
  const categoriesWithModules = new Set<SourceCategory>(
    input.extractedSources
      .filter((entry) => entry.occurrences.length > 0)
      .map((entry) => entry.source.category),
  );

  // Missing required official document categories (spec4 §3.1)
  for (const category of SOURCE_CATEGORIES) {
    if (!uploadedCategories.has(category)) {
      issues.push(makeIssue("missing_source_category", `sources.${category}`, "blocking"));
    }
  }

  // Carry forward parser warnings & unmapped content locations (scoped when targetModuleNumber is set)
  const unmappedLocations: string[] = [];
  const totalHourCandidates: Array<{ value: number; reference: ProvenanceReference }> = [];

  for (const { scopedEntry: entry, scopedWarnings } of scopedPairs) {
    for (const parserWarning of scopedWarnings) {
      const location = parserWarning.location ?? entry.source.documentVersionId;
      const ref: ProvenanceReference = {
        documentId: entry.source.documentId,
        documentVersionId: entry.source.documentVersionId,
        location,
      };
      issues.push(
        makeIssue(
          parserWarning.code,
          `${entry.source.filename}:${location}`,
          parserWarning.severity,
          [ref],
        ),
      );
    }
    for (const unmapped of entry.unmappedReferences) {
      unmappedLocations.push(unmapped.location);
      issues.push(
        makeIssue("unmapped_content", `${entry.source.filename}:${unmapped.location}`, "warning", [
          unmapped.reference,
        ]),
      );
    }
    totalHourCandidates.push(...entry.totalHourCandidates);
  }

  // Partition occurrences into identified (by normalizedModuleNumber) vs Case E unassigned
  const groupedByNumber = new Map<string, RichModuleOccurrence[]>();
  const unassignedRich: RichModuleOccurrence[] = [];

  for (const entry of workingSources) {
    for (const rich of entry.occurrences) {
      const norm = rich.occurrence.normalizedModuleNumber;
      if (!norm) {
        unassignedRich.push(rich);
      } else {
        const list = groupedByNumber.get(norm) ?? [];
        list.push(rich);
        groupedByNumber.set(norm, list);
      }
    }
  }

  const orderedNumbers = [...groupedByNumber.keys()].sort(compareNormalizedModuleNumbers);
  const modules: ModuleProposal[] = [];
  const allModuleOccurrences: ModuleOccurrence[] = [];
  const moduleCodeByNormalized = new Map<string, string>();
  const moduleIndexByNormalized = new Map<string, number>();

  const competencies: CurriculumProposal["competencies"] = [];
  const competencyByKey = new Map<string, CurriculumProposal["competencies"][number]>();
  const competencyDescriptionCandidates = new Map<
    string,
    Array<{ value: string; reference: ProvenanceReference; fieldPath: string }>
  >();

  const evaluationCriteria: CurriculumProposal["evaluationCriteria"] = [];
  const criterionByKey = new Map<string, CurriculumProposal["evaluationCriteria"][number]>();

  for (const normNumber of orderedNumbers) {
    const rawGroup = groupedByNumber.get(normNumber)!;
    const moduleIndex = modules.length;
    moduleIndexByNormalized.set(normNumber, moduleIndex);

    // Case F: detect duplicate occurrences of the SAME section kind within the SAME document version.
    // Complementary section kinds (e.g. gp_presentation + gp_planning, or ge_analysis + ge_practical_spec
    // + ge_knowledge_spec) belong to the same module and are assembled cleanly.
    const byDocAndKind = new Map<string, RichModuleOccurrence[]>();
    for (const rich of rawGroup) {
      const key = `${rich.occurrence.reference.documentVersionId}:${rich.occurrence.kind}`;
      const list = byDocAndKind.get(key) ?? [];
      list.push(rich);
      byDocAndKind.set(key, list);
    }

    const primaryOccurrences: RichModuleOccurrence[] = [];
    let hasDuplicateBoundary = false;

    for (const sameKindList of byDocAndKind.values()) {
      primaryOccurrences.push(sameKindList[0]!);
      if (sameKindList.length > 1) {
        hasDuplicateBoundary = true;
        for (const dup of sameKindList) {
          dup.occurrence.ambiguityReason =
            dup.occurrence.ambiguityReason ??
            `Doublon potentiel : plusieurs sections de type « ${dup.occurrence.kind} » portent le même numéro de module dans le même document.`;
        }
      }
    }

    // Preserve ALL raw occurrences (including duplicates) without blindly concatenating duplicate bodies
    for (const rich of rawGroup) {
      allModuleOccurrences.push(rich.occurrence);
    }

    const prioritized = sortByCategoryPriority(primaryOccurrences);

    // 1. Official module number (preserve raw official string from highest-priority source)
    const primaryNumberOcc = prioritized.find((item) => item.occurrence.rawModuleNumber);
    const displayNumber = primaryNumberOcc?.occurrence.rawModuleNumber ?? normNumber;
    const numberRefs = dedupeReferences(prioritized.map((item) => item.occurrence.reference));
    const moduleNumberField: ReferencedText = { value: displayNumber, references: numberRefs };
    moduleCodeByNormalized.set(normNumber, displayNumber);

    // 2. Competency statement reconciliation (PE, GP, GE)
    const statementCandidates = prioritized
      .filter((item) => item.occurrence.competencyStatement && item.competencyStatementReference)
      .map((item) => ({
        raw: item.occurrence.competencyStatement!,
        norm: normalizeTitleForComparison(item.occurrence.competencyStatement!),
        reference: item.competencyStatementReference!,
      }));

    let competencyStatementField: ReferencedText | undefined;
    const confirmedCompetencyNorms = new Set<string>();
    if (statementCandidates.length > 0) {
      const primaryStmt = statementCandidates[0]!;
      const matchingRefs = statementCandidates
        .filter((candidate) => candidate.norm === primaryStmt.norm)
        .map((candidate) => candidate.reference);
      competencyStatementField = {
        value: primaryStmt.raw,
        references: dedupeReferences(matchingRefs),
      };
      for (const candidate of statementCandidates) {
        if (candidate.norm.length >= 6) {
          confirmedCompetencyNorms.add(candidate.norm);
        }
      }
    }

    // 3. Official title reconciliation (Case C detection without false-positive on PE competency-as-heading)
    const titleCandidates = prioritized
      .filter((item) => item.occurrence.rawTitle && item.titleReference)
      .map((item) => ({
        raw: item.occurrence.rawTitle!,
        norm: normalizeTitleForComparison(item.occurrence.rawTitle!),
        category: item.occurrence.sourceCategory,
        reference: item.titleReference!,
      }));

    let hasConflict = false;
    let titleField: ReferencedText;

    if (titleCandidates.length === 0) {
      // Fallback only to the extracted competency statement if no explicit short title existed
      // (e.g. GE-only module whose header had "Compétence N° 04" + "Énoncée de la compétence : ...")
      if (competencyStatementField) {
        titleField = {
          value: competencyStatementField.value,
          references: competencyStatementField.references,
        };
      } else {
        titleField = {
          value: `Module ${displayNumber}`,
          references: [],
        };
      }
    } else {
      // Group titles by normalized string
      const distinctTitles = new Map<
        string,
        { raw: string; categories: Set<SourceCategory>; references: ProvenanceReference[] }
      >();
      for (const candidate of titleCandidates) {
        const existing = distinctTitles.get(candidate.norm);
        if (existing) {
          existing.categories.add(candidate.category);
          existing.references.push(candidate.reference);
        } else {
          distinctTitles.set(candidate.norm, {
            raw: candidate.raw,
            categories: new Set([candidate.category]),
            references: [candidate.reference],
          });
        }
      }

      if (distinctTitles.size === 1) {
        const only = [...distinctTitles.values()][0]!;
        titleField = {
          value: only.raw,
          references: dedupeReferences(only.references),
        };
      } else {
        // Check if PDM used the confirmed competency statement as its module heading while
        // GP/GE supplied a short module title alongside that exact same competency statement.
        const pdmCandidate = titleCandidates.find((candidate) => candidate.category === "pdm");
        const nonPdmDistinct = [...distinctTitles.entries()].filter(
          ([norm, info]) =>
            !(
              pdmCandidate &&
              norm === pdmCandidate.norm &&
              info.categories.size === 1 &&
              info.categories.has("pdm")
            ),
        );
        const pdmTitleMatchesCompetency =
          pdmCandidate !== undefined &&
          confirmedCompetencyNorms.has(pdmCandidate.norm) &&
          nonPdmDistinct.length === 1;

        if (pdmTitleMatchesCompetency && pdmCandidate) {
          // PDM heading matches GP/GE competency statement; no genuine contradiction.
          const pdmRefs = distinctTitles.get(pdmCandidate.norm)?.references ?? [
            pdmCandidate.reference,
          ];
          titleField = {
            value: pdmCandidate.raw,
            references: dedupeReferences(pdmRefs),
          };
        } else {
          // Genuine title conflict across sources or sections (Case C)
          hasConflict = true;
          const primary = titleCandidates[0]!;
          const primaryRefs = distinctTitles.get(primary.norm)?.references ?? [primary.reference];
          titleField = {
            value: primary.raw,
            references: dedupeReferences(primaryRefs),
          };
          conflicts.push({
            fieldPath: `modules[${moduleIndex}].title`,
            values: [...distinctTitles.values()].map((entry) => ({
              value: entry.raw,
              reference: entry.references[0]!,
            })),
          });
        }
      }
    }

    // 4. Planned hours reconciliation (NEVER default missing to 0; NEVER pick silently on conflict)
    const hoursCandidates = prioritized
      .filter(
        (item) =>
          item.occurrence.plannedHours !== undefined && item.plannedHoursReference !== undefined,
      )
      .map((item) => ({
        value: item.occurrence.plannedHours!,
        reference: item.plannedHoursReference!,
      }));

    let plannedHoursField: ModuleProposal["plannedHours"];
    if (hoursCandidates.length > 0) {
      const distinctHours = new Map<number, { value: number; references: ProvenanceReference[] }>();
      for (const candidate of hoursCandidates) {
        const existing = distinctHours.get(candidate.value);
        if (existing) {
          existing.references.push(candidate.reference);
        } else {
          distinctHours.set(candidate.value, {
            value: candidate.value,
            references: [candidate.reference],
          });
        }
      }

      if (distinctHours.size === 1) {
        const only = [...distinctHours.values()][0]!;
        plannedHoursField = {
          value: only.value,
          references: dedupeReferences(only.references),
        };
      } else {
        // Contradictory durations across sources/sections: do NOT silently choose a value.
        hasConflict = true;
        plannedHoursField = undefined;
        conflicts.push({
          fieldPath: `modules[${moduleIndex}].plannedHours`,
          values: [...distinctHours.values()].map((entry) => ({
            value: String(entry.value),
            reference: entry.references[0]!,
          })),
        });
      }
    }

    // 5. Evaluation duration (from Guide d'Évaluation only, strictly separate from plannedHours)
    const geAnalysisEval = prioritized.find(
      (item) =>
        item.occurrence.kind === "ge_analysis" &&
        item.occurrence.evaluationHours !== undefined &&
        item.evaluationHoursReference !== undefined,
    );
    let evaluationDurationField: ModuleProposal["evaluationDurationHours"];
    if (geAnalysisEval) {
      evaluationDurationField = {
        value: geAnalysisEval.occurrence.evaluationHours!,
        references: [geAnalysisEval.evaluationHoursReference!],
      };
    } else {
      const geSpecEvals = prioritized.filter(
        (item) =>
          item.occurrence.sourceCategory === "guide_evaluation" &&
          item.occurrence.evaluationHours !== undefined &&
          item.evaluationHoursReference !== undefined,
      );
      if (geSpecEvals.length > 0) {
        const sumEval =
          Math.round(
            geSpecEvals.reduce((acc, item) => acc + item.occurrence.evaluationHours!, 0) * 100,
          ) / 100;
        evaluationDurationField = {
          value: sumEval,
          references: dedupeReferences(geSpecEvals.map((item) => item.evaluationHoursReference!)),
        };
      }
    }

    // 6. Module objectives, competencies, and evaluation criteria (from primary non-duplicate occurrences)
    const objectivesByNorm = new Map<string, ReferencedText>();
    const moduleCompetencyCodes: ReferencedText[] = [];
    const seenModCompCodes = new Set<string>();
    const moduleCriteriaCodes: ReferencedText[] = [];
    const seenModCritCodes = new Set<string>();

    for (const rich of prioritized) {
      for (const obj of rich.objectives) {
        const key = normalizeTitleForComparison(obj.text);
        if (!key) continue;
        const existing = objectivesByNorm.get(key);
        if (existing) {
          existing.references = dedupeReferences([...existing.references, obj.reference]);
        } else {
          objectivesByNorm.set(key, { value: obj.text, references: [obj.reference] });
        }
      }

      for (const comp of rich.competencies) {
        if (!seenModCompCodes.has(comp.code)) {
          seenModCompCodes.add(comp.code);
          moduleCompetencyCodes.push({ value: comp.code, references: [comp.reference] });
        }
        const existingComp = competencyByKey.get(comp.code);
        if (!existingComp) {
          const compIndex = competencies.length;
          const record: CurriculumProposal["competencies"][number] = {
            code: { value: comp.code, references: [comp.reference] },
            description: { value: comp.description, references: [comp.reference] },
            origin: "official",
            moduleNumber: displayNumber,
          };
          competencies.push(record);
          competencyByKey.set(comp.code, record);
          competencyDescriptionCandidates.set(comp.code, [
            {
              value: comp.description,
              reference: comp.reference,
              fieldPath: `competencies[${compIndex}].description`,
            },
          ]);
        } else {
          existingComp.code.references = dedupeReferences([
            ...existingComp.code.references,
            comp.reference,
          ]);
          const list = competencyDescriptionCandidates.get(comp.code) ?? [];
          list.push({
            value: comp.description,
            reference: comp.reference,
            fieldPath: list[0]?.fieldPath ?? `competencies[0].description`,
          });
          competencyDescriptionCandidates.set(comp.code, list);
        }
      }

      for (const crit of rich.evaluationCriteria) {
        const scopedCode = `${displayNumber}.${crit.code}`;
        const critCode = /^\d+\.\d+/.test(crit.code) ? `M${displayNumber}-${crit.code}` : crit.code;
        if (!seenModCritCodes.has(critCode)) {
          seenModCritCodes.add(critCode);
          moduleCriteriaCodes.push({ value: critCode, references: [crit.reference] });
        }
        const existingCrit = criterionByKey.get(scopedCode);
        if (!existingCrit) {
          const record: CurriculumProposal["evaluationCriteria"][number] = {
            code: { value: critCode, references: [crit.reference] },
            description: { value: crit.description, references: [crit.reference] },
            moduleNumber: displayNumber,
          };
          evaluationCriteria.push(record);
          criterionByKey.set(scopedCode, record);
        } else {
          existingCrit.code.references = dedupeReferences([
            ...existingCrit.code.references,
            crit.reference,
          ]);
          existingCrit.description.references = dedupeReferences([
            ...existingCrit.description.references,
            crit.reference,
          ]);
        }
      }
    }

    // 7. Source coverage & reconciliation status
    const sourceCoverage = SOURCE_CATEGORIES.filter((cat) =>
      rawGroup.some((item) => item.occurrence.sourceCategory === cat),
    );
    const missingUploadedCategories = SOURCE_CATEGORIES.filter(
      (cat) => uploadedCategories.has(cat) && !sourceCoverage.includes(cat),
    );
    // Flag missing_module_source when a module is absent from another uploaded document
    // that actually carries module definitions (or when at least one of the 3 official categories is missing it).
    const missingFromPopulatedCategory = SOURCE_CATEGORIES.filter(
      (cat) => categoriesWithModules.has(cat) && !sourceCoverage.includes(cat),
    );
    if (missingFromPopulatedCategory.length > 0) {
      issues.push(
        makeIssue(
          "missing_module_source",
          `modules[${moduleIndex}].sourceCoverage`,
          "warning",
          numberRefs,
        ),
      );
    }

    let reconciliationStatus: ModuleReconciliationStatus;
    if (hasConflict) {
      reconciliationStatus = "conflict";
    } else if (hasDuplicateBoundary) {
      reconciliationStatus = "potential_duplicate";
    } else if (
      sourceCoverage.length < SOURCE_CATEGORIES.length ||
      missingUploadedCategories.length > 0
    ) {
      reconciliationStatus = "missing_source";
    } else {
      reconciliationStatus = "confirmed";
    }

    modules.push({
      moduleNumber: moduleNumberField,
      normalizedModuleNumber: normNumber,
      code: { value: displayNumber, references: numberRefs },
      title: titleField,
      ...(competencyStatementField ? { competencyStatement: competencyStatementField } : {}),
      ...(plannedHoursField ? { plannedHours: plannedHoursField } : {}),
      ...(evaluationDurationField ? { evaluationDurationHours: evaluationDurationField } : {}),
      objectives: [...objectivesByNorm.values()],
      competencyCodes: moduleCompetencyCodes,
      evaluationCriteriaCodes: moduleCriteriaCodes,
      sourceCoverage,
      occurrenceIds: rawGroup.map((item) => item.occurrence.id),
      reconciliationStatus,
    });
  }

  // Case D: Same normalized title appearing under DIFFERENT official module numbers
  const modulesByTitle = new Map<string, number[]>();
  modules.forEach((mod, index) => {
    const normTitle = normalizeTitleForComparison(mod.title.value);
    if (normTitle.length < 4) return;
    const list = modulesByTitle.get(normTitle) ?? [];
    list.push(index);
    modulesByTitle.set(normTitle, list);
  });
  for (const indices of modulesByTitle.values()) {
    if (indices.length < 2) continue;
    for (const idx of indices) {
      modules[idx]!.reconciliationStatus = "conflict";
    }
  }

  // Case E: Unassigned occurrences (missing or unreadable official module number)
  const unassignedOccurrences: ModuleOccurrence[] = unassignedRich.map((rich) => rich.occurrence);

  // Assemble sequences mapped to their logical module code
  const sequences: CurriculumProposal["sequences"] = [];
  for (const entry of workingSources) {
    for (const seq of entry.sequences) {
      const displayModuleCode = seq.normalizedModuleNumber
        ? (moduleCodeByNormalized.get(seq.normalizedModuleNumber) ??
          seq.rawModuleNumber ??
          seq.normalizedModuleNumber)
        : (seq.rawModuleNumber ?? "");
      if (!displayModuleCode) continue;
      const modIdx = seq.normalizedModuleNumber
        ? moduleIndexByNormalized.get(seq.normalizedModuleNumber)
        : undefined;
      const moduleRef =
        modIdx !== undefined ? modules[modIdx]!.code.references : seq.code.references;
      sequences.push({
        code: seq.code,
        moduleCode: { value: displayModuleCode, references: moduleRef.slice(0, 1) },
        title: seq.title,
        ...(seq.plannedHours
          ? {
              plannedHours: {
                value: seq.plannedHours.value,
                references: [seq.plannedHours.reference],
              },
            }
          : {}),
        objectives: seq.objectives,
        competencyCodes: seq.competencyCodes,
        seances: seq.seances,
      });
    }

    for (const comp of entry.standaloneCompetencies) {
      const existingComp = competencyByKey.get(comp.code);
      if (!existingComp) {
        const compIndex = competencies.length;
        const record: CurriculumProposal["competencies"][number] = {
          code: { value: comp.code, references: [comp.reference] },
          description: { value: comp.description, references: [comp.reference] },
          origin: "official",
        };
        competencies.push(record);
        competencyByKey.set(comp.code, record);
        competencyDescriptionCandidates.set(comp.code, [
          {
            value: comp.description,
            reference: comp.reference,
            fieldPath: `competencies[${compIndex}].description`,
          },
        ]);
      } else {
        const list = competencyDescriptionCandidates.get(comp.code) ?? [];
        list.push({
          value: comp.description,
          reference: comp.reference,
          fieldPath: list[0]?.fieldPath ?? `competencies[0].description`,
        });
        competencyDescriptionCandidates.set(comp.code, list);
      }
    }

    for (const crit of entry.standaloneCriteria) {
      const existingCrit = criterionByKey.get(`standalone:${crit.code}`);
      if (!existingCrit) {
        const record: CurriculumProposal["evaluationCriteria"][number] = {
          code: { value: crit.code, references: [crit.reference] },
          description: { value: crit.description, references: [crit.reference] },
        };
        evaluationCriteria.push(record);
        criterionByKey.set(`standalone:${crit.code}`, record);
      }
    }
  }

  // Competency description conflicts
  for (const list of competencyDescriptionCandidates.values()) {
    const distinct = new Map(list.map((candidate) => [candidate.value, candidate]));
    if (distinct.size < 2) continue;
    const first = list[0];
    if (!first) continue;
    conflicts.push({
      fieldPath: first.fieldPath,
      values: [...distinct.values()].map((candidate) => ({
        value: candidate.value,
        reference: candidate.reference,
      })),
    });
  }

  // Official programme total hours (D-15: present only with official provenance; conflict if sources disagree)
  let approvedTotalsHours: CurriculumProposal["approvedTotalsHours"];
  if (totalHourCandidates.length > 0) {
    const distinctTotals = new Map<number, { value: number; reference: ProvenanceReference }>();
    for (const candidate of totalHourCandidates) {
      if (!distinctTotals.has(candidate.value)) {
        distinctTotals.set(candidate.value, candidate);
      }
    }
    if (distinctTotals.size === 1) {
      approvedTotalsHours = {
        value: totalHourCandidates[0]!.value,
        references: dedupeReferences(totalHourCandidates.map((candidate) => candidate.reference)),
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
      ...(cleanedTargetModule ? { targetModuleNumber: cleanedTargetModule } : {}),
      modules,
      sequences,
      competencies,
      evaluationCriteria,
      conflicts,
      unmappedLocations,
      moduleOccurrences: allModuleOccurrences,
      unassignedOccurrences,
      ...(approvedTotalsHours ? { approvedTotalsHours } : {}),
    },
    issues,
  };
}
