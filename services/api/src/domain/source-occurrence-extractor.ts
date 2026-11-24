import type {
  ModuleOccurrence,
  ModuleOccurrenceKind,
  ParsedElement,
  ProvenanceReference,
  ReferencedText,
  SourceCategory,
} from "@ipa/contracts";
import {
  cleanExtractedText,
  cleanRawModuleNumber,
  normalizeModuleNumber,
  parseFrenchHours,
} from "./module-identity.js";
import type { ParsedSource } from "./curriculum-extraction.js";

export interface ExtractedObjective {
  text: string;
  reference: ProvenanceReference;
}

export interface ExtractedCriterion {
  code: string;
  description: string;
  reference: ProvenanceReference;
}

export interface ExtractedCompetency {
  code: string;
  description: string;
  reference: ProvenanceReference;
}

export interface ExtractedSequence {
  code: ReferencedText;
  title: ReferencedText;
  plannedHours?: { value: number; reference: ProvenanceReference };
  objectives: ReferencedText[];
  competencyCodes: ReferencedText[];
  seances: Array<{
    title: ReferencedText;
    plannedMinutes: { value: number; references: ProvenanceReference[] };
  }>;
  moduleOccurrenceId: string;
  normalizedModuleNumber?: string;
  rawModuleNumber?: string;
}

export interface RichModuleOccurrence {
  occurrence: ModuleOccurrence;
  titleReference?: ProvenanceReference;
  competencyStatementReference?: ProvenanceReference;
  plannedHoursReference?: ProvenanceReference;
  evaluationHoursReference?: ProvenanceReference;
  objectives: ExtractedObjective[];
  competencies: ExtractedCompetency[];
  evaluationCriteria: ExtractedCriterion[];
}

export interface ExtractedSourceData {
  source: ParsedSource;
  occurrences: RichModuleOccurrence[];
  sequences: ExtractedSequence[];
  standaloneCompetencies: ExtractedCompetency[];
  standaloneCriteria: ExtractedCriterion[];
  totalHourCandidates: Array<{ value: number; reference: ProvenanceReference }>;
  unmappedReferences: Array<{ location: string; reference: ProvenanceReference }>;
}

const DOT_LEADER_LINE = /\.{4,}\s*\d+\s*$/;
const CROSS_REFERENCE_LINE =
  /(?:^|\b)(?:rappel\s*:?\s*)?voir\s+(?:le\s+)?modules?\b|\bparall[èe]le\s+avec\b|\bpr[ée]alable\s+[àa]\b/i;
const GE_FOOTER_LINE = /^P\*\s*:|[ée]preuve\s+pratique.*[ée]preuve\s+de\s+connaissances/i;
const PROGRAMME_CODE_LINE = /^code\s*:\s*[A-Z]{2,4}[-.\s]\d{2}[-.\s]\d{4}\b/i;
const TOTAL_DURATION_LINE =
  /^(?:(?:dur[ée]e|volume\s+horaire|masse\s+horaire)\s+(?:totale?|globale?|du\s+programme|officielle?)|total(?:\s+(?:horaire|heures?|du\s+programme))?)\s*:?\s*(\d+(?:[.,]\d+)?)\s*(?:h|heures?)?$/i;

function isTocOrSummaryPage(text: string, category: SourceCategory): boolean {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const head = lines.slice(0, 6).join(" ");
  if (/\b(?:SOMMAIRE|TABLE\s+DES\s+MATI[ÈE]RES)\b/i.test(head)) {
    return true;
  }
  const dotLeaderCount = lines.filter((line) => DOT_LEADER_LINE.test(line)).length;
  if (dotLeaderCount >= 3) {
    return true;
  }
  if (category === "guide_pedagogique") {
    const simpleModuleLines = lines.filter((line) => /^module\s+\d+\s*:/i.test(line));
    const hasDetailedContent = lines.some((line) =>
      /^(?:dur[ée]e|comp[ée]tence|[ée]nonc[ée]|[ée]l[ée]ments?\s+de)/i.test(line),
    );
    if (simpleModuleLines.length >= 4 && !hasDetailedContent) {
      return true;
    }
  }
  return false;
}

function isDocumentBoilerplatePage(text: string): boolean {
  const head = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 8)
    .join(" ");
  return /\b(?:REMERCIEMENTS|[ÉE]QUIPE\s+DE\s+(?:PRODUCTION|R[ÉE]ALISATION)|PR[ÉE]SENTATION\s+DU\s+PROGRAMME|VOCABULAIRE|BUTS\s+DU\s+PROGRAMME|COMP[ÉE]TENCES\s+VIS[ÉE]ES|RENSEIGNEMENTS\s+G[ÉE]N[ÉE]RAUX|SCH[ÉE]MA\s+DE\s+LA\s+STRAT[ÉE]GIE|R[ŌO]LE\s+ET\s+FONCTIONS)\b/i.test(
    head,
  );
}

function detectGeSheetKind(lines: readonly string[]): ModuleOccurrenceKind | null {
  for (const line of lines.slice(0, 3)) {
    if (/^ANALYSE\s+DU\s+PROGRAMME\b/.test(line)) {
      return "ge_analysis";
    }
    if (/^TABLEAU\s+DE\s+SP[ÉE]CIFICATION.*CONNAISSANCES\s+PRATIQUES/i.test(line)) {
      return "ge_knowledge_spec";
    }
    if (/^TABLEAU\s+DE\s+SP[ÉE]CIFICATION.*[ÉE]PREUVES?\s+PRATIQUES?/i.test(line)) {
      return "ge_practical_spec";
    }
  }
  return null;
}

function stripTrailingTitlePunctuation(value: string): string {
  return cleanExtractedText(value)
    .replace(/\s*\.\s*$/, "")
    .trim();
}

function extractInlineDuration(text: string): {
  titlePart: string;
  hours: number | null;
} {
  const labelled = /^(.*?)\s+dur[ée]e\s*:?\s*(.+)$/i.exec(text);
  if (labelled) {
    const parsed = parseFrenchHours(labelled[2] ?? "");
    if (parsed !== null) {
      return { titlePart: labelled[1]?.trim() ?? "", hours: parsed };
    }
  }
  const parenthesized = /^(.*?)\s*\(\s*(\d+(?:[.,]\d+)?\s*(?:h|heures?))\s*\)\s*$/i.exec(text);
  if (parenthesized) {
    const parsed = parseFrenchHours(parenthesized[2] ?? "");
    if (parsed !== null) {
      return { titlePart: parenthesized[1]?.trim() ?? "", hours: parsed };
    }
  }
  const trailing = /^(.*?)\s*[-–—]\s*(\d+(?:[.,]\d+)?\s*(?:h|heures?))\s*$/i.exec(text);
  if (trailing) {
    const parsed = parseFrenchHours(trailing[2] ?? "");
    if (parsed !== null) {
      return { titlePart: trailing[1]?.trim() ?? "", hours: parsed };
    }
  }
  return { titlePart: text.trim(), hours: null };
}

function extractNumberedItems(cellText: string): Array<{ code: string; text: string }> {
  const results: Array<{ code: string; text: string }> = [];
  const lines = cellText
    .split("\n")
    .map((line) => cleanExtractedText(line))
    .filter(Boolean);

  let current: { code: string; text: string } | null = null;
  for (const line of lines) {
    const match =
      /^(\d+(?:[.-]\d+){1,2})\s*(?:[.)-]\s+|\s+)(.+)$/.exec(line) ??
      /^(\d+)\s*[.)-]\s+(.+)$/.exec(line);
    if (match) {
      if (current) results.push(current);
      current = {
        code: match[1]!.replace(/-/g, "."),
        text: match[2]!.trim(),
      };
    } else if (current) {
      current.text = `${current.text} ${line}`.trim();
    }
  }
  if (current) results.push(current);
  return results;
}

function extractTableIntoOccurrence(
  table: string[][],
  category: SourceCategory,
  reference: ProvenanceReference,
  target: RichModuleOccurrence,
): boolean {
  if (table.length === 0) return false;
  let extractedAny = false;
  const headerRow = table[0]?.map((cell) => cleanExtractedText(cell).toLowerCase()) ?? [];

  if (category === "pdm") {
    for (let rowIndex = 0; rowIndex < table.length; rowIndex++) {
      const row = table[rowIndex] ?? [];
      const col0 = cleanExtractedText(row[0] ?? "");
      const col1 = cleanExtractedText(row[1] ?? "");
      if (/^[ée]nonc[ée]\s+de\s+la\s+comp[ée]tence$/i.test(col0)) {
        const nextRow = table[rowIndex + 1];
        const statement = cleanExtractedText(nextRow?.[0] ?? "");
        if (statement && !target.occurrence.competencyStatement) {
          target.occurrence.competencyStatement = statement;
          target.competencyStatementReference = reference;
          extractedAny = true;
        }
        continue;
      }
      const leftItems = extractNumberedItems(row[0] ?? "");
      for (const item of leftItems) {
        if (/^\d+$/.test(item.code) && item.text.length >= 4) {
          target.objectives.push({ text: `${item.code}. ${item.text}`, reference });
          extractedAny = true;
        }
      }
      const rightItems = extractNumberedItems(row[1] ?? "");
      for (const item of rightItems) {
        if (/^\d+\.\d+(?:\.\d+)?$/.test(item.code) && item.text.length >= 4) {
          target.evaluationCriteria.push({
            code: item.code,
            description: item.text,
            reference,
          });
          extractedAny = true;
        }
      }
      if (col0 || col1) extractedAny = true;
    }
    return extractedAny;
  }

  if (category === "guide_pedagogique") {
    const isPlanningTable =
      headerRow.some((cell) => cell.includes("compétence") || cell.includes("competence")) &&
      headerRow.some((cell) => cell.includes("critère") || cell.includes("critere"));
    if (isPlanningTable || table.some((row) => row.length >= 3)) {
      for (let rowIndex = isPlanningTable ? 1 : 0; rowIndex < table.length; rowIndex++) {
        const row = table[rowIndex] ?? [];
        const leftItems = extractNumberedItems(row[0] ?? "");
        for (const item of leftItems) {
          if (/^\d+$/.test(item.code) && item.text.length >= 4) {
            target.objectives.push({ text: `${item.code}. ${item.text}`, reference });
            extractedAny = true;
          }
        }
        const rightCell = row[row.length - 1] ?? "";
        const rightItems = extractNumberedItems(rightCell);
        for (const item of rightItems) {
          if (/^\d+\.\d+(?:\.\d+)?$/.test(item.code) && item.text.length >= 4) {
            target.evaluationCriteria.push({
              code: item.code,
              description: item.text,
              reference,
            });
            extractedAny = true;
          }
        }
      }
      return extractedAny || isPlanningTable;
    }

    // GP presentation card table containing COMPÉTENCE : ...
    for (const row of table) {
      for (const cell of row) {
        const compMatch =
          /COMP[ÉE]TENCE\s*:\s*([^\n]+(?:\n(?!(?:PR[ÉE]SENTATION|DESCRIPTION|CONTEXTE)\s*:)[^\n]+)*)/i.exec(
            cell,
          );
        if (compMatch && !target.occurrence.competencyStatement) {
          const statement = cleanExtractedText(compMatch[1] ?? "");
          if (statement) {
            target.occurrence.competencyStatement = statement;
            target.competencyStatementReference = reference;
            extractedAny = true;
          }
        }
      }
    }
    return extractedAny;
  }

  if (category === "guide_evaluation") {
    for (const row of table) {
      for (const cell of row) {
        const items = extractNumberedItems(cell);
        for (const item of items) {
          if (/^\d+\.\d+(?:\.\d+)?$/.test(item.code) && item.text.length >= 4) {
            target.evaluationCriteria.push({
              code: item.code,
              description: item.text,
              reference,
            });
            extractedAny = true;
          }
        }
      }
    }
    return extractedAny;
  }

  return false;
}

interface ParsedHeaderResult {
  kind: ModuleOccurrenceKind;
  rawModuleNumber?: string;
  normalizedModuleNumber?: string;
  rawTitle?: string;
  plannedHours?: number;
  evaluationHours?: number;
  unidentifiedNumber?: boolean;
  ambiguityReason?: string;
}

function tryParseModuleHeader(line: string, category: SourceCategory): ParsedHeaderResult | null {
  if (DOT_LEADER_LINE.test(line) || CROSS_REFERENCE_LINE.test(line) || GE_FOOTER_LINE.test(line)) {
    return null;
  }

  // GP planning header: "Module N° 01 Code : EL-02-2001"
  if (category === "guide_pedagogique") {
    const gpPlanning =
      /^module\s+n[°ºo]\.?\s*:?\s*([A-Za-z0-9][A-Za-z0-9._/-]*)\s+code\s*:\s*\S+$/i.exec(line);
    if (gpPlanning) {
      const rawNum = cleanRawModuleNumber(gpPlanning[1]!);
      const normNum = rawNum ? normalizeModuleNumber(rawNum) : null;
      if (rawNum && normNum) {
        return {
          kind: "gp_planning",
          rawModuleNumber: rawNum,
          normalizedModuleNumber: normNum,
        };
      }
    }

    // GP presentation card: "MODULE N° :02" or "MODULE N°01" or "MODULE N° : 19" (standalone line)
    const gpPresentation = /^module\s+n[°ºo]\.?\s*:?\s*([A-Za-z0-9][A-Za-z0-9._/-]*)\s*$/i.exec(
      line,
    );
    if (gpPresentation) {
      const rawNum = cleanRawModuleNumber(gpPresentation[1]!);
      const normNum = rawNum ? normalizeModuleNumber(rawNum) : null;
      if (rawNum && normNum) {
        return {
          kind: "gp_presentation",
          rawModuleNumber: rawNum,
          normalizedModuleNumber: normNum,
        };
      }
    }
  }

  // Standard numbered module header:
  // "MODULE N°01 : ANALYSER LA FONCTION DE TRAVAIL"
  // "Module N° 15 : Mini projet. Durée de l'évaluation : 4.5 h"
  // "Module M01 : Maintenance"
  // "Module 1 Maintenance"
  const numbered =
    /^module\s*(?:n[°ºo]\.?|num[ée]ro|#)?\s*:?\s*([A-Za-z0-9][A-Za-z0-9._/-]*)(?:\s*[:.\-–—]\s*(.*)|\s+(.*))?$/i.exec(
      line,
    );
  if (numbered) {
    const token = numbered[1]!;
    const rawNum = cleanRawModuleNumber(token);
    const normNum = rawNum ? normalizeModuleNumber(rawNum) : null;
    if (rawNum && normNum) {
      const remainder = (numbered[2] ?? numbered[3] ?? "").trim();

      // Separate "Durée de l'évaluation : ..." if present on the same line
      const evalDurationMatch = /^(.*?)\s*dur[ée]e\s+de\s+l['’][ée]valuation\s*:?\s*(.*)$/i.exec(
        remainder,
      );
      if (evalDurationMatch) {
        const evalHours = parseFrenchHours(evalDurationMatch[2] ?? "");
        const titlePart = stripTrailingTitlePunctuation(evalDurationMatch[1] ?? "");
        return {
          kind: category === "guide_evaluation" ? "ge_analysis" : "generic",
          rawModuleNumber: rawNum,
          normalizedModuleNumber: normNum,
          ...(titlePart ? { rawTitle: titlePart } : {}),
          ...(evalHours !== null ? { evaluationHours: evalHours } : {}),
        };
      }

      const { titlePart, hours } = extractInlineDuration(remainder);
      const cleanedTitle = stripTrailingTitlePunctuation(titlePart);
      return {
        kind: category === "pdm" ? "pdm_definition" : "generic",
        rawModuleNumber: rawNum,
        normalizedModuleNumber: normNum,
        ...(cleanedTitle ? { rawTitle: cleanedTitle } : {}),
        ...(hours !== null ? { plannedHours: hours } : {}),
      };
    }
  }

  // Case E: Explicit module header with missing/unreadable number, e.g.
  // "MODULE N° : ???", "MODULE N° :", "Module : Titre sans numéro", "Module N° — Maintenance"
  const missingNumWithNo =
    /^module\s+n[°ºo]\.?\s*:?\s*(?:[?]+|x+|nc|n\/a|—|-)?\s*(?:[:.\-–—]\s*(.*))?$/i.exec(line);
  if (missingNumWithNo) {
    const rest = missingNumWithNo[1]?.trim() ?? "";
    const { titlePart, hours } = extractInlineDuration(rest);
    return {
      kind: category === "pdm" ? "pdm_definition" : "generic",
      unidentifiedNumber: true,
      ...(titlePart ? { rawTitle: stripTrailingTitlePunctuation(titlePart) } : {}),
      ...(hours !== null ? { plannedHours: hours } : {}),
      ambiguityReason: "Numéro de module absent ou illisible dans l'en-tête officiel.",
    };
  }

  const moduleColonNoNum = /^module\s*:\s*(.+)$/i.exec(line);
  if (moduleColonNoNum) {
    const body = moduleColonNoNum[1]!.trim();
    const firstToken = body.split(/[\s:–—-]+/)[0] ?? "";
    if (!normalizeModuleNumber(firstToken)) {
      const { titlePart, hours } = extractInlineDuration(body);
      return {
        kind: category === "pdm" ? "pdm_definition" : "generic",
        unidentifiedNumber: true,
        ...(titlePart ? { rawTitle: stripTrailingTitlePunctuation(titlePart) } : {}),
        ...(hours !== null ? { plannedHours: hours } : {}),
        ambiguityReason: "En-tête de module sans numéro officiel identifiable.",
      };
    }
  }

  return null;
}

function tryParseGeSheetOccurrence(
  lines: readonly string[],
  reference: ProvenanceReference,
  occurrenceId: string,
): RichModuleOccurrence | null {
  const sheetKind = detectGeSheetKind(lines);
  if (!sheetKind) return null;

  let rawModuleNumber: string | undefined;
  let normalizedModuleNumber: string | undefined;
  let rawTitle: string | undefined;
  let evaluationHours: number | undefined;
  let competencyStatement: string | undefined;
  let unidentified = false;

  const headerLines = lines.slice(0, 10);
  for (let i = 0; i < headerLines.length; i++) {
    const line = headerLines[i]!;
    if (GE_FOOTER_LINE.test(line)) continue;

    // Match "Module N° 01 : Métier et formation." or "Compétence N° 04 Durée de l'évaluation : 9 h"
    const idLine =
      /^(?:module|comp[ée]tence)\s+n[°ºo]\.?\s*:?\s*([A-Za-z0-9][A-Za-z0-9._/-]*)?(.*)$/i.exec(
        line,
      );
    if (idLine) {
      const candidateNum = idLine[1]?.trim() ?? "";
      const rawNum = candidateNum ? cleanRawModuleNumber(candidateNum) : null;
      const normNum = rawNum ? normalizeModuleNumber(rawNum) : null;
      if (rawNum && normNum) {
        rawModuleNumber = rawNum;
        normalizedModuleNumber = normNum;
      } else {
        unidentified = true;
      }

      const rest = (idLine[2] ?? "").trim();
      const evalSplit = /^(.*?)\s*dur[ée]e\s+de\s+l['’][ée]valuation\s*:?\s*(.*)$/i.exec(rest);
      const beforeEval = (evalSplit ? evalSplit[1] : rest)?.replace(/^[:.\-–—\s]+/, "").trim();
      if (beforeEval && !/^code\s*:/i.test(beforeEval)) {
        const cleaned = stripTrailingTitlePunctuation(beforeEval);
        if (cleaned) rawTitle = cleaned;
      }
      if (evalSplit) {
        const parsedEval = parseFrenchHours(evalSplit[2] ?? "");
        if (parsedEval !== null) evaluationHours = parsedEval;
      }
      continue;
    }

    const evalOnly = /^dur[ée]e\s+de\s+l['’][ée]valuation\s*:?\s*(.*)$/i.exec(line);
    if (evalOnly && evaluationHours === undefined) {
      const parsedEval = parseFrenchHours(evalOnly[1] ?? "");
      if (parsedEval !== null) evaluationHours = parsedEval;
      continue;
    }

    const compLine = /^[ée]nonc[ée]e?\s+de\s+la\s+comp[ée]tence\s*:?\s*(.*)$/i.exec(line);
    if (compLine) {
      const parts: string[] = [];
      const firstPart = cleanExtractedText(compLine[1] ?? "");
      if (firstPart) parts.push(firstPart);
      const nextLine = headerLines[i + 1];
      const strippedNext = nextLine ? nextLine.replace(/^["'«\s]+/, "") : "";
      if (
        nextLine &&
        !firstPart.endsWith(".") &&
        !/^(?:objet|aspect|[ée]l[ée]ment|crit[èe]re|pond[ée]ration|strat[ée]gie|indice|appr\.|[ée]val\.|\d+\.)/i.test(
          strippedNext,
        ) &&
        !/^tableau\s+de\s+sp[ée]cification/i.test(strippedNext)
      ) {
        parts.push(cleanExtractedText(nextLine));
      }
      const joined = parts.join(" ").trim();
      if (joined) competencyStatement = joined;
    }
  }

  if (!normalizedModuleNumber && !unidentified) {
    unidentified = true;
  }

  const occurrence: ModuleOccurrence = {
    id: occurrenceId,
    sourceCategory: "guide_evaluation",
    kind: sheetKind,
    ...(rawModuleNumber ? { rawModuleNumber } : {}),
    ...(normalizedModuleNumber ? { normalizedModuleNumber } : {}),
    ...(rawTitle ? { rawTitle } : {}),
    ...(competencyStatement ? { competencyStatement } : {}),
    ...(evaluationHours !== undefined ? { evaluationHours } : {}),
    reference,
    ...(unidentified
      ? { ambiguityReason: "Fiche d'évaluation sans numéro de module identifiable." }
      : {}),
  };

  return {
    occurrence,
    ...(rawTitle ? { titleReference: reference } : {}),
    ...(competencyStatement ? { competencyStatementReference: reference } : {}),
    ...(evaluationHours !== undefined ? { evaluationHoursReference: reference } : {}),
    objectives: [],
    competencies: [],
    evaluationCriteria: [],
  };
}

function makeReference(source: ParsedSource, element: ParsedElement): ProvenanceReference {
  return {
    documentId: source.documentId,
    documentVersionId: source.documentVersionId,
    location: element.location,
  };
}

/**
 * Extracts per-document module occurrences, sequences, competencies, evaluation criteria,
 * and total-hours candidates from a single parsed official document.
 */
export function extractSourceOccurrences(source: ParsedSource): ExtractedSourceData {
  const occurrences: RichModuleOccurrence[] = [];
  const sequences: ExtractedSequence[] = [];
  const standaloneCompetencies: ExtractedCompetency[] = [];
  const standaloneCriteria: ExtractedCriterion[] = [];
  const totalHourCandidates: Array<{ value: number; reference: ProvenanceReference }> = [];
  const unmappedReferences: Array<{ location: string; reference: ProvenanceReference }> = [];

  let activeOccurrence: RichModuleOccurrence | undefined;
  let activeSequence: ExtractedSequence | undefined;
  let occurrenceCounter = 0;
  let sharedBoundaryPageLocation: string | undefined;

  const nextOccurrenceId = () =>
    `${source.category}:${source.documentVersionId}:occ-${++occurrenceCounter}`;

  const hasSecondPartMarker =
    source.category === "pdm" &&
    source.document.elements.some(
      (el) => el.kind === "text" && /DEUXI[ÈE]ME\s+PARTIE/i.test(el.text),
    );
  let seenSecondPart = !hasSecondPartMarker;

  const isRunningHeaderLine = (value: string): boolean =>
    /^BTP\b|^Centre\s+National\b|^Programme\s+d['’][ée]tudes\b|^DEUXI[ÈE]ME\s+PARTIE\b/i.test(
      value,
    ) ||
    PROGRAMME_CODE_LINE.test(value) ||
    GE_FOOTER_LINE.test(value);

  for (const element of source.document.elements) {
    const reference = makeReference(source, element);

    if (element.kind === "table") {
      const table = element.table ?? [];
      const pagePrefix = /^page\s+\d+\b/i.exec(element.location)?.[0]?.toLowerCase();
      if (
        pagePrefix &&
        sharedBoundaryPageLocation &&
        sharedBoundaryPageLocation.toLowerCase() === pagePrefix
      ) {
        // Shared boundary page: without vertical coordinates from the parser, attributing
        // tables on a mixed page risks leaking a previous module's table into the next module.
        if (table.length > 0) {
          unmappedReferences.push({ location: element.location, reference });
        }
        continue;
      }
      if (activeOccurrence) {
        extractTableIntoOccurrence(table, source.category, reference, activeOccurrence);
        activeOccurrence.occurrence.endLocation = element.location;
        continue;
      }
      // Fallback: check table rows for generic lines (simple fixtures)
      let matchedInTable = false;
      for (const row of table) {
        const line = cleanExtractedText(row.join(" "));
        if (!line) continue;
        const totalMatch = TOTAL_DURATION_LINE.exec(line);
        if (totalMatch) {
          const val = Number(totalMatch[1]!.replace(",", "."));
          if (Number.isFinite(val) && val > 0) {
            totalHourCandidates.push({ value: val, reference });
            matchedInTable = true;
          }
        }
      }
      if (
        !matchedInTable &&
        table.length > 0 &&
        !isDocumentBoilerplatePage(table.flat().join(" "))
      ) {
        unmappedReferences.push({ location: element.location, reference });
      }
      continue;
    }

    const rawText = element.text ?? "";
    if (!rawText.trim()) continue;

    if (hasSecondPartMarker && !seenSecondPart) {
      if (/DEUXI[ÈE]ME\s+PARTIE/i.test(rawText)) {
        seenSecondPart = true;
      }
    }

    const lines = rawText
      .split("\n")
      .map((line) => cleanExtractedText(line))
      .filter(Boolean);

    // Always scan for explicit programme total duration even on front-matter pages.
    let foundTotalOnElement = false;
    for (const line of lines) {
      const totalMatch = TOTAL_DURATION_LINE.exec(line);
      if (totalMatch) {
        const val = Number(totalMatch[1]!.replace(",", "."));
        if (Number.isFinite(val) && val > 0) {
          totalHourCandidates.push({ value: val, reference });
          foundTotalOnElement = true;
        }
      }
    }

    if (isTocOrSummaryPage(rawText, source.category)) {
      continue;
    }
    if (hasSecondPartMarker && !seenSecondPart) {
      continue;
    }
    if (isDocumentBoilerplatePage(rawText)) {
      continue;
    }

    // Guide d'Évaluation structured sheet detection (ANALYSE DU PROGRAMME / TABLEAU DE SPECIFICATION)
    if (source.category === "guide_evaluation" && detectGeSheetKind(lines) !== null) {
      const geSheet = tryParseGeSheetOccurrence(lines, reference, nextOccurrenceId());
      if (geSheet) {
        occurrences.push(geSheet);
        activeOccurrence = geSheet;
        activeSequence = undefined;
        sharedBoundaryPageLocation = undefined;
        continue;
      }
    }

    let elementMatchedSomething = foundTotalOnElement;
    let expectingTitleNextLine = false;
    let expectingCompetencyNextLine = false;
    let collectingCompetencyContinuation = false;
    let collectingPdmTitle = false;
    let sawContentBeforeHeaderOnElement = false;
    let headersStartedOnElement = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (TOTAL_DURATION_LINE.test(line)) {
        elementMatchedSomething = true;
        continue;
      }
      if (PROGRAMME_CODE_LINE.test(line)) {
        elementMatchedSomething = true;
        continue;
      }

      if (expectingTitleNextLine && activeOccurrence) {
        expectingTitleNextLine = false;
        if (!/^(?:dur[ée]e|code|comp[ée]tence|objectif)/i.test(line)) {
          const cleaned = stripTrailingTitlePunctuation(line);
          if (cleaned) {
            activeOccurrence.occurrence.rawTitle = cleaned;
            activeOccurrence.titleReference = reference;
            elementMatchedSomething = true;
            continue;
          }
        }
      }

      if (expectingCompetencyNextLine && activeOccurrence) {
        expectingCompetencyNextLine = false;
        if (!/^(?:pr[ée]sentation|description|contexte|dur[ée]e)/i.test(line)) {
          activeOccurrence.occurrence.competencyStatement = line;
          activeOccurrence.competencyStatementReference = reference;
          collectingCompetencyContinuation = !line.endsWith(".");
          elementMatchedSomething = true;
          continue;
        }
      }

      if (collectingCompetencyContinuation && activeOccurrence) {
        if (
          /^(?:pr[ée]sentation|description|contexte|strat[ée]gies?|activit[ée]s?|condition|mat[ée]riel|r[ée]f[ée]rences?|[ée]l[ée]ments?\s+de|dur[ée]e|code|module|titre|objectif|crit[èe]res?|•|-|\d+[.)-\s])/i.test(
            line,
          )
        ) {
          collectingCompetencyContinuation = false;
        } else if (activeOccurrence.occurrence.competencyStatement) {
          activeOccurrence.occurrence.competencyStatement =
            `${activeOccurrence.occurrence.competencyStatement} ${line}`.trim();
          if (line.endsWith(".")) {
            collectingCompetencyContinuation = false;
          }
          elementMatchedSomething = true;
          continue;
        }
      }

      const header = tryParseModuleHeader(line, source.category);
      if (header) {
        // If this page already had content belonging to the previous active occurrence,
        // record this page as the previous occurrence's endLocation and flag the shared boundary.
        if (activeOccurrence && sawContentBeforeHeaderOnElement) {
          activeOccurrence.occurrence.endLocation = element.location;
          const pagePrefix = /^page\s+\d+\b/i.exec(element.location)?.[0];
          if (pagePrefix) {
            sharedBoundaryPageLocation = pagePrefix;
          }
        }
        headersStartedOnElement += 1;
        if (headersStartedOnElement > 1) {
          const pagePrefix = /^page\s+\d+\b/i.exec(element.location)?.[0];
          if (pagePrefix) {
            sharedBoundaryPageLocation = pagePrefix;
          }
        }
        const occ: ModuleOccurrence = {
          id: nextOccurrenceId(),
          sourceCategory: source.category,
          kind: header.kind,
          ...(header.rawModuleNumber ? { rawModuleNumber: header.rawModuleNumber } : {}),
          ...(header.normalizedModuleNumber
            ? { normalizedModuleNumber: header.normalizedModuleNumber }
            : {}),
          ...(header.rawTitle ? { rawTitle: header.rawTitle } : {}),
          ...(header.plannedHours !== undefined ? { plannedHours: header.plannedHours } : {}),
          ...(header.evaluationHours !== undefined
            ? { evaluationHours: header.evaluationHours }
            : {}),
          reference,
          ...(header.ambiguityReason ? { ambiguityReason: header.ambiguityReason } : {}),
        };
        const rich: RichModuleOccurrence = {
          occurrence: occ,
          ...(header.rawTitle ? { titleReference: reference } : {}),
          ...(header.plannedHours !== undefined ? { plannedHoursReference: reference } : {}),
          ...(header.evaluationHours !== undefined ? { evaluationHoursReference: reference } : {}),
          objectives: [],
          competencies: [],
          evaluationCriteria: [],
        };
        occurrences.push(rich);
        activeOccurrence = rich;
        activeSequence = undefined;
        collectingCompetencyContinuation = false;
        collectingPdmTitle = source.category === "pdm" && header.kind === "pdm_definition";
        elementMatchedSomething = true;
        continue;
      }

      if (activeOccurrence && headersStartedOnElement === 0 && !isRunningHeaderLine(line)) {
        sawContentBeforeHeaderOnElement = true;
      }

      // Multi-line wrapped uppercase title in PDM right after "MODULE N°XX : ..."
      if (collectingPdmTitle && activeOccurrence) {
        if (
          /^(?:dur[ée]e\s*:|objectifs\b|standards\b|[ée]nonc[ée]\b)/i.test(line) ||
          /^[a-z]/.test(line)
        ) {
          collectingPdmTitle = false;
        } else if (
          activeOccurrence.occurrence.rawTitle &&
          line === line.toUpperCase() &&
          line.length >= 3 &&
          !/^BTP\b|^CENTRE\s+NATIONAL\b/i.test(line)
        ) {
          const joined = stripTrailingTitlePunctuation(
            `${activeOccurrence.occurrence.rawTitle} ${line}`,
          );
          activeOccurrence.occurrence.rawTitle = joined;
          elementMatchedSomething = true;
          continue;
        } else {
          collectingPdmTitle = false;
        }
      }

      // GP "TITRE :" / "Titre : ... Durée : ..."
      const titreMatch = /^titre\s*:\s*(.*)$/i.exec(line);
      if (titreMatch && activeOccurrence) {
        const rest = titreMatch[1]?.trim() ?? "";
        if (!rest) {
          expectingTitleNextLine = true;
        } else {
          const { titlePart, hours } = extractInlineDuration(rest);
          const cleaned = stripTrailingTitlePunctuation(titlePart);
          if (cleaned) {
            activeOccurrence.occurrence.rawTitle = cleaned;
            activeOccurrence.titleReference = reference;
          }
          if (hours !== null) {
            activeOccurrence.occurrence.plannedHours = hours;
            activeOccurrence.plannedHoursReference = reference;
          }
        }
        elementMatchedSomething = true;
        continue;
      }

      // GP/PE "Enoncé de compétence :" or "COMPÉTENCE :" (statement, not coded competency)
      const statementMatch = /^(?:[ée]nonc[ée]e?\s+de\s+(?:la\s+)?comp[ée]tence)\s*:\s*(.*)$/i.exec(
        line,
      );
      if (statementMatch && activeOccurrence) {
        const rest = statementMatch[1]?.trim() ?? "";
        if (rest) {
          activeOccurrence.occurrence.competencyStatement = rest;
          activeOccurrence.competencyStatementReference = reference;
          collectingCompetencyContinuation = !rest.endsWith(".");
        } else {
          expectingCompetencyNextLine = true;
        }
        elementMatchedSomething = true;
        continue;
      }
      if (/^comp[ée]tence\s*:$/i.test(line) && activeOccurrence) {
        expectingCompetencyNextLine = true;
        elementMatchedSomething = true;
        continue;
      }

      // Evaluation duration line (NEVER assign to plannedHours)
      const evalDurationLine = /^dur[ée]e\s+de\s+l['’][ée]valuation\s*:?\s*(.*)$/i.exec(line);
      if (evalDurationLine && activeOccurrence) {
        const parsedEval = parseFrenchHours(evalDurationLine[1] ?? "");
        if (parsedEval !== null) {
          activeOccurrence.occurrence.evaluationHours = parsedEval;
          activeOccurrence.evaluationHoursReference = reference;
        }
        elementMatchedSomething = true;
        continue;
      }

      // Module duration line ("Durée : 30 h", "Durée : 90h heures Théorie : ...", "Durée 100 heures")
      const durationLine = /^dur[ée]e\s*:?\s*(.+)$/i.exec(line);
      if (durationLine && activeOccurrence) {
        const parsedHours = parseFrenchHours(durationLine[1] ?? "");
        if (parsedHours !== null) {
          activeOccurrence.occurrence.plannedHours = parsedHours;
          activeOccurrence.plannedHoursReference = reference;
          elementMatchedSomething = true;
          continue;
        }
      }

      // Sequence duration line ("Durée séquence : 40 h")
      const seqDurationLine = /^dur[ée]e\s+(?:de\s+la\s+)?s[ée]quence\s*:?\s*(.+)$/i.exec(line);
      if (seqDurationLine && activeSequence) {
        const parsedHours = parseFrenchHours(seqDurationLine[1] ?? "");
        if (parsedHours !== null) {
          activeSequence.plannedHours = { value: parsedHours, reference };
          elementMatchedSomething = true;
          continue;
        }
      }

      // Sequence line
      const sequenceMatch = /^s[ée]quence\s*\d*\s*:?\s*(.+)$/i.exec(line);
      if (sequenceMatch) {
        if (activeOccurrence) {
          const { titlePart, hours } = extractInlineDuration(line);
          const label = titlePart || line;
          const seq: ExtractedSequence = {
            code: { value: label, references: [reference] },
            title: { value: label, references: [reference] },
            ...(hours !== null ? { plannedHours: { value: hours, reference } } : {}),
            objectives: [],
            competencyCodes: [],
            seances: [],
            moduleOccurrenceId: activeOccurrence.occurrence.id,
            normalizedModuleNumber: activeOccurrence.occurrence.normalizedModuleNumber,
            rawModuleNumber: activeOccurrence.occurrence.rawModuleNumber,
          };
          sequences.push(seq);
          activeSequence = seq;
          elementMatchedSomething = true;
        } else {
          unmappedReferences.push({ location: element.location, reference });
        }
        continue;
      }

      // Séance line
      const seanceMatch = /^s[ée]ance\s*\d*\s*:?\s*(.+)$/i.exec(line);
      if (seanceMatch && activeSequence) {
        const rawTitle = seanceMatch[1]?.trim() || line;
        const minMatch = /(\d+)\s*min(?:utes?)?/i.exec(rawTitle);
        const minutes = minMatch ? Number(minMatch[1]) : 0;
        activeSequence.seances.push({
          title: { value: rawTitle, references: [reference] },
          plannedMinutes: {
            value: minutes,
            references: minMatch ? [reference] : [],
          },
        });
        elementMatchedSomething = true;
        continue;
      }

      // Explicit Objectif line (require ":" so section headings like "OBJECTIFS STANDARDS" or
      // "OBJECTIF OPÉRATIONNEL DE PREMIER NIVEAU" are never extracted as fake objectives)
      const objectiveMatch = /^objectif(?:\s+\d+)?\s*:\s*(.+)$/i.exec(line);
      if (objectiveMatch) {
        const value = objectiveMatch[1]?.trim() || line;
        if (activeSequence) {
          activeSequence.objectives.push({ value, references: [reference] });
          elementMatchedSomething = true;
        } else if (activeOccurrence) {
          activeOccurrence.objectives.push({ text: value, reference });
          elementMatchedSomething = true;
        }
        continue;
      }

      // Explicit coded competency ("Compétence C01 Diagnostiquer" / "Compétence : C01 ...")
      const competencyMatch =
        /^(?:comp[ée]tence|code)\s*:?\s*([A-Z]{1,4}\d+[A-Z0-9._-]*)\s*(.*)$/i.exec(line);
      if (competencyMatch && !PROGRAMME_CODE_LINE.test(line)) {
        const code = competencyMatch[1]!;
        const description = competencyMatch[2]?.trim() || code;
        const item: ExtractedCompetency = { code, description, reference };
        if (activeOccurrence) {
          activeOccurrence.competencies.push(item);
        } else {
          standaloneCompetencies.push(item);
        }
        if (activeSequence) {
          activeSequence.competencyCodes.push({ value: code, references: [reference] });
        }
        elementMatchedSomething = true;
        continue;
      }

      // Explicit evaluation criterion ("Critère : CR01 ...")
      const criterionMatch = /^crit[èe]re\s*:?\s*([A-Z0-9][A-Z0-9._-]*)\s*(.*)$/i.exec(line);
      if (criterionMatch) {
        const code = criterionMatch[1]!;
        const description = criterionMatch[2]?.trim() || code;
        const item: ExtractedCriterion = { code, description, reference };
        if (activeOccurrence) {
          activeOccurrence.evaluationCriteria.push(item);
        } else {
          standaloneCriteria.push(item);
        }
        elementMatchedSomething = true;
        continue;
      }
    }

    if (activeOccurrence && lines.length > 3) {
      // Multi-line continuation page inside an active module occurrence (e.g. page 2 of a GP/GE module)
      activeOccurrence.occurrence.endLocation = element.location;
      elementMatchedSomething = true;
    }

    if (!elementMatchedSomething) {
      unmappedReferences.push({ location: element.location, reference });
    }
  }

  return {
    source,
    occurrences,
    sequences,
    standaloneCompetencies,
    standaloneCriteria,
    totalHourCandidates,
    unmappedReferences,
  };
}
