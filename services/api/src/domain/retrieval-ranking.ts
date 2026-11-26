import type { AffectedSessionRef } from "@ipa/contracts";
import { canonicalAffectedSessionKey } from "./amendment-rules.js";

const CURRICULUM_CODE_RE = /\b(?:[A-Z]{1,4}[-_.]?\d+(?:\.\d+)*)\b/gi;

export interface RawRetrievalCandidate {
  chunkId: string;
  content: string;
  location: string;
  /** Cosine distance returned by pgvector `<=>` (0 = identical, 2 = opposite). */
  cosineDistance: number;
  /** Raw PostgreSQL ts_rank_cd score (>= 0). */
  lexicalRank: number;
}

export interface RankedRetrievalScore {
  vectorScore: number;
  lexicalScore: number;
  exactCodeBoost: number;
  combinedScore: number;
}

export interface RankingOptions {
  enableExactCodeBoost?: boolean;
  vectorWeight?: number;
  lexicalWeight?: number;
  exactCodeWeight?: number;
  minCombinedScore?: number;
  topK?: number;
}

export const DEFAULT_RANKING_OPTIONS = {
  enableExactCodeBoost: true,
  vectorWeight: 0.65,
  lexicalWeight: 0.25,
  exactCodeWeight: 0.2,
  minCombinedScore: 0.15,
  topK: 8,
} as const;

/**
 * Extracts normalized curriculum codes (e.g. M04, C1.2, CE2.1, S1, TP03, MOD-04)
 * from a query or chunk text for deterministic exact-code boosting.
 */
export function extractCurriculumCodes(text: string): Set<string> {
  const found = new Set<string>();
  const matches = text.match(CURRICULUM_CODE_RE);
  if (!matches) return found;
  for (const raw of matches) {
    const normalized = raw.toUpperCase();
    // Require at least one letter and one digit (already enforced by regex, double check).
    if (/[A-Z]/.test(normalized) && /\d/.test(normalized)) {
      found.add(normalized);
    }
  }
  return found;
}

export function computeHybridScore(
  candidate: RawRetrievalCandidate,
  queryCodes: ReadonlySet<string>,
  options?: RankingOptions,
): RankedRetrievalScore {
  const vectorWeight = options?.vectorWeight ?? DEFAULT_RANKING_OPTIONS.vectorWeight;
  const lexicalWeight = options?.lexicalWeight ?? DEFAULT_RANKING_OPTIONS.lexicalWeight;
  const exactCodeWeight = options?.exactCodeWeight ?? DEFAULT_RANKING_OPTIONS.exactCodeWeight;
  const enableExactCodeBoost =
    options?.enableExactCodeBoost ?? DEFAULT_RANKING_OPTIONS.enableExactCodeBoost;

  const rawVector = Number.isFinite(candidate.cosineDistance)
    ? 1 - candidate.cosineDistance
    : 0;
  const vectorScore = Math.max(0, Math.min(1, rawVector));

  const safeLexical =
    Number.isFinite(candidate.lexicalRank) && candidate.lexicalRank > 0
      ? candidate.lexicalRank
      : 0;
  const lexicalScore = safeLexical > 0 ? safeLexical / (1 + safeLexical) : 0;

  let exactCodeBoost = 0;
  if (enableExactCodeBoost && queryCodes.size > 0) {
    const chunkCodes = extractCurriculumCodes(`${candidate.location} ${candidate.content}`);
    let matched = 0;
    for (const code of queryCodes) {
      if (chunkCodes.has(code)) {
        matched += 1;
      }
    }
    exactCodeBoost = matched / queryCodes.size;
  }

  const combinedScore =
    vectorWeight * vectorScore +
    lexicalWeight * lexicalScore +
    (enableExactCodeBoost ? exactCodeWeight * exactCodeBoost : 0);

  return {
    vectorScore: roundScore(vectorScore),
    lexicalScore: roundScore(lexicalScore),
    exactCodeBoost: roundScore(exactCodeBoost),
    combinedScore: roundScore(combinedScore),
  };
}

function roundScore(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function rankRetrievalCandidates<T extends RawRetrievalCandidate>(
  candidates: readonly T[],
  query: string,
  options?: RankingOptions,
): {
  status: "grounded" | "source_not_found";
  evidenceStatus: "sufficient" | "source_not_found";
  ranked: Array<T & RankedRetrievalScore>;
} {
  const topK = options?.topK ?? DEFAULT_RANKING_OPTIONS.topK;
  const minCombinedScore =
    options?.minCombinedScore ?? DEFAULT_RANKING_OPTIONS.minCombinedScore;
  const queryCodes = extractCurriculumCodes(query);

  const scored = candidates
    .map((candidate) => ({
      ...candidate,
      ...computeHybridScore(candidate, queryCodes, options),
    }))
    .filter((entry) => entry.combinedScore >= minCombinedScore)
    .sort((a, b) => {
      if (b.combinedScore !== a.combinedScore) {
        return b.combinedScore - a.combinedScore;
      }
      return a.chunkId.localeCompare(b.chunkId);
    })
    .slice(0, topK);

  if (scored.length === 0) {
    return {
      status: "source_not_found",
      evidenceStatus: "source_not_found",
      ranked: [],
    };
  }

  return {
    status: "grounded",
    evidenceStatus: "sufficient",
    ranked: scored,
  };
}

/**
 * Server-side learner session-unlock filter over authoritative `instructor_amendments.affected_sessions`
 * (never `source_chunks.metadata_json`). Fail-closed when `unlockedSessionKeys` is empty.
 */
export function matchesUnlockedSessionKeys(
  affectedSessions: readonly AffectedSessionRef[],
  unlockedSessionKeys: ReadonlySet<string>,
): boolean {
  if (unlockedSessionKeys.size === 0 || affectedSessions.length === 0) {
    return false;
  }
  const normalizedUnlocked = new Set<string>();
  for (const key of unlockedSessionKeys) {
    const trimmed = key.trim().toUpperCase();
    if (trimmed.length > 0) normalizedUnlocked.add(trimmed);
  }

  for (const ref of affectedSessions) {
    const canonical = canonicalAffectedSessionKey(ref).toUpperCase();
    if (normalizedUnlocked.has(canonical)) {
      return true;
    }
    if (ref.sessionTemplateId && normalizedUnlocked.has(ref.sessionTemplateId.toUpperCase())) {
      return true;
    }
  }
  return false;
}
