import type {
  CurriculumIssue,
  CurriculumProposal,
  ParsedDocument,
  SourceCategory,
} from "@ipa/contracts";
import { reconcileExtractedSources } from "./curriculum-reconciliation.js";
import { extractSourceOccurrences } from "./source-occurrence-extractor.js";

export interface ParsedSource {
  documentId: string;
  documentVersionId: string;
  filename: string;
  category: SourceCategory;
  document: ParsedDocument;
}

/**
 * Deterministic multi-document proposal builder: extracts per-source module occurrences
 * from PDM, Guide Pédagogique, and Guide d'Évaluation, then reconciles them by official
 * module number with full per-field provenance and explicit conflict/ambiguity reporting.
 */
export function buildCurriculumProposal(input: {
  subjectId: string;
  sources: ParsedSource[];
  targetModuleNumber?: string | null;
}): {
  proposal: CurriculumProposal;
  warnings: CurriculumIssue[];
} {
  const extractedSources = input.sources.map((source) => extractSourceOccurrences(source));
  const { proposal, issues } = reconcileExtractedSources({
    subjectId: input.subjectId,
    extractedSources,
    targetModuleNumber: input.targetModuleNumber,
  });
  return { proposal, warnings: issues };
}
