import {
  normalizeModuleNumber,
  type CurriculumProposal,
  type CurriculumVersionDiff,
  type DiffChangeKind,
  type FieldDiff,
  type ModuleProposal,
  type SequenceProposal,
  type SourceCategory,
  type SourceVersionDiffItem,
  type SourceVersionDiffSnapshot,
  type StructuralDiffItem,
} from "@ipa/contracts";

export interface SourceVersionRecordForDiff {
  documentId: string;
  category: SourceCategory;
  versionId: string;
  versionNumber: number;
  originalFilename: string | null;
  sha256: string | null;
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function normalizeUpperKey(value: string): string {
  return normalizeText(value).toUpperCase();
}

export function canonicalModuleKey(mod: ModuleProposal): string {
  const raw = mod.moduleNumber?.value ?? mod.code.value;
  const normalized = mod.normalizedModuleNumber ?? normalizeModuleNumber(raw);
  return `module:${normalized ?? normalizeUpperKey(mod.code.value)}`;
}

export function canonicalModuleKeyFromCode(moduleCode: string, normalizedNumber?: string): string {
  const normalized = normalizedNumber ?? normalizeModuleNumber(moduleCode);
  return `module:${normalized ?? normalizeUpperKey(moduleCode)}`;
}

export function buildModuleKeyResolver(
  modules: readonly ModuleProposal[],
): (moduleCode: string) => string {
  const byCode = new Map<string, string>();
  for (const mod of modules) {
    const key = canonicalModuleKey(mod);
    byCode.set(normalizeUpperKey(mod.code.value), key);
    if (mod.moduleNumber) {
      byCode.set(normalizeUpperKey(mod.moduleNumber.value), key);
    }
    if (mod.normalizedModuleNumber) {
      byCode.set(normalizeUpperKey(mod.normalizedModuleNumber), key);
    }
    const normCode = normalizeModuleNumber(mod.code.value);
    if (normCode) {
      byCode.set(normalizeUpperKey(normCode), key);
    }
  }
  return (moduleCode: string) => {
    const direct = byCode.get(normalizeUpperKey(moduleCode));
    if (direct) return direct;
    const norm = normalizeModuleNumber(moduleCode);
    if (norm) {
      const viaNorm = byCode.get(normalizeUpperKey(norm));
      if (viaNorm) return viaNorm;
    }
    return canonicalModuleKeyFromCode(moduleCode);
  };
}

export function canonicalSequenceKey(
  sequence: SequenceProposal,
  resolveParentModuleKey?: (moduleCode: string) => string,
): string {
  const parent = resolveParentModuleKey
    ? resolveParentModuleKey(sequence.moduleCode.value)
    : canonicalModuleKeyFromCode(sequence.moduleCode.value);
  return `${parent}|sequence:${normalizeUpperKey(sequence.code.value)}`;
}

export function canonicalSeanceKey(
  parentSequenceKey: string,
  seanceTitle: string,
  occurrenceIndex = 0,
): string {
  const base = `${parentSequenceKey}|seance:${normalizeUpperKey(seanceTitle)}`;
  return occurrenceIndex > 0 ? `${base}#${occurrenceIndex}` : base;
}

function stringListValues(items: ReadonlyArray<{ value: string }> | undefined): string[] {
  return (items ?? []).map((item) => normalizeText(item.value));
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function compareScalar(
  diffs: FieldDiff[],
  field: string,
  before: string | number | null,
  after: string | number | null,
): void {
  if (before !== after) {
    diffs.push({ field, before, after });
  }
}

function compareStringArray(
  diffs: FieldDiff[],
  field: string,
  before: string[],
  after: string[],
): void {
  if (!arraysEqual(before, after)) {
    diffs.push({ field, before, after });
  }
}

function diffByKey<T>(
  fromEntries: ReadonlyMap<string, { item: T; label: string; parentKey: string | null }>,
  toEntries: ReadonlyMap<string, { item: T; label: string; parentKey: string | null }>,
  compareItems: (fromItem: T, toItem: T) => FieldDiff[],
): StructuralDiffItem[] {
  const allKeys = Array.from(new Set([...fromEntries.keys(), ...toEntries.keys()])).sort();
  const result: StructuralDiffItem[] = [];

  for (const key of allKeys) {
    const before = fromEntries.get(key);
    const after = toEntries.get(key);
    if (!before && after) {
      result.push({
        key,
        label: after.label,
        parentKey: after.parentKey,
        changeKind: "added",
        changedFields: [],
      });
      continue;
    }
    if (before && !after) {
      result.push({
        key,
        label: before.label,
        parentKey: before.parentKey,
        changeKind: "removed",
        changedFields: [],
      });
      continue;
    }
    if (before && after) {
      const changedFields = compareItems(before.item, after.item);
      result.push({
        key,
        label: after.label,
        parentKey: after.parentKey,
        changeKind: changedFields.length > 0 ? "modified" : "unchanged",
        changedFields,
      });
    }
  }

  return result;
}

function indexSeances(
  proposal: CurriculumProposal,
  resolveParentModuleKey: (moduleCode: string) => string,
): Map<
  string,
  {
    item: { title: string; plannedMinutes: number };
    label: string;
    parentKey: string | null;
  }
> {
  const map = new Map<
    string,
    { item: { title: string; plannedMinutes: number }; label: string; parentKey: string | null }
  >();
  for (const sequence of proposal.sequences) {
    const seqKey = canonicalSequenceKey(sequence, resolveParentModuleKey);
    const seenCounts = new Map<string, number>();
    for (const seance of sequence.seances) {
      const normTitle = normalizeUpperKey(seance.title.value);
      const count = seenCounts.get(normTitle) ?? 0;
      seenCounts.set(normTitle, count + 1);
      const key = canonicalSeanceKey(seqKey, seance.title.value, count);
      map.set(key, {
        item: {
          title: normalizeText(seance.title.value),
          plannedMinutes: seance.plannedMinutes.value,
        },
        label: `${sequence.code.value} — ${normalizeText(seance.title.value)}`,
        parentKey: seqKey,
      });
    }
  }
  return map;
}

export function diffSourceVersionSnapshots(
  fromSources: readonly SourceVersionRecordForDiff[],
  toSources: readonly SourceVersionRecordForDiff[],
): SourceVersionDiffItem[] {
  const fromMap = new Map(fromSources.map((s) => [s.documentId, s] as const));
  const toMap = new Map(toSources.map((s) => [s.documentId, s] as const));
  const allDocIds = Array.from(new Set([...fromMap.keys(), ...toMap.keys()])).sort();

  const toSnapshot = (s: SourceVersionRecordForDiff): SourceVersionDiffSnapshot => ({
    versionId: s.versionId,
    versionNumber: s.versionNumber,
    originalFilename: s.originalFilename,
    sha256: s.sha256,
  });

  return allDocIds.map((documentId) => {
    const before = fromMap.get(documentId);
    const after = toMap.get(documentId);
    if (!before && after) {
      return {
        documentId,
        category: after.category,
        changeKind: "added",
        fromVersion: null,
        toVersion: toSnapshot(after),
      };
    }
    if (before && !after) {
      return {
        documentId,
        category: before.category,
        changeKind: "removed",
        fromVersion: toSnapshot(before),
        toVersion: null,
      };
    }
    const changed =
      before!.versionId !== after!.versionId ||
      before!.versionNumber !== after!.versionNumber ||
      before!.sha256 !== after!.sha256;
    return {
      documentId,
      category: after!.category,
      changeKind: changed ? "modified" : "unchanged",
      fromVersion: toSnapshot(before!),
      toVersion: toSnapshot(after!),
    };
  });
}

/**
 * Computes a deterministic structural + source-version diff between two curriculum versions.
 * Pure domain logic: zero DB or UI dependencies.
 */
export function diffCurriculumProposals(
  fromProposal: CurriculumProposal,
  toProposal: CurriculumProposal,
  options?: {
    fromSources?: readonly SourceVersionRecordForDiff[];
    toSources?: readonly SourceVersionRecordForDiff[];
  },
): CurriculumVersionDiff {
  const fromTotal = fromProposal.approvedTotalsHours?.value ?? null;
  const toTotal = toProposal.approvedTotalsHours?.value ?? null;
  const totalChangeKind: DiffChangeKind =
    fromTotal === null && toTotal === null
      ? "unchanged"
      : fromTotal === null && toTotal !== null
        ? "added"
        : fromTotal !== null && toTotal === null
          ? "removed"
          : fromTotal !== toTotal
            ? "modified"
            : "unchanged";

  const fromModules = new Map(
    fromProposal.modules.map((mod) => [
      canonicalModuleKey(mod),
      {
        item: mod,
        label: `${mod.moduleNumber?.value ?? mod.code.value} — ${normalizeText(mod.title.value)}`,
        parentKey: null,
      },
    ]),
  );
  const toModules = new Map(
    toProposal.modules.map((mod) => [
      canonicalModuleKey(mod),
      {
        item: mod,
        label: `${mod.moduleNumber?.value ?? mod.code.value} — ${normalizeText(mod.title.value)}`,
        parentKey: null,
      },
    ]),
  );

  const modulesDiff = diffByKey(fromModules, toModules, (before, after) => {
    const diffs: FieldDiff[] = [];
    compareScalar(diffs, "code", normalizeText(before.code.value), normalizeText(after.code.value));
    compareScalar(
      diffs,
      "title",
      normalizeText(before.title.value),
      normalizeText(after.title.value),
    );
    compareScalar(
      diffs,
      "plannedHours",
      before.plannedHours?.value ?? null,
      after.plannedHours?.value ?? null,
    );
    compareScalar(
      diffs,
      "evaluationDurationHours",
      before.evaluationDurationHours?.value ?? null,
      after.evaluationDurationHours?.value ?? null,
    );
    compareScalar(
      diffs,
      "competencyStatement",
      before.competencyStatement ? normalizeText(before.competencyStatement.value) : null,
      after.competencyStatement ? normalizeText(after.competencyStatement.value) : null,
    );
    compareStringArray(
      diffs,
      "objectives",
      stringListValues(before.objectives),
      stringListValues(after.objectives),
    );
    compareStringArray(
      diffs,
      "competencyCodes",
      stringListValues(before.competencyCodes),
      stringListValues(after.competencyCodes),
    );
    compareStringArray(
      diffs,
      "evaluationCriteriaCodes",
      stringListValues(before.evaluationCriteriaCodes),
      stringListValues(after.evaluationCriteriaCodes),
    );
    return diffs;
  });

  const resolveFromModuleKey = buildModuleKeyResolver(fromProposal.modules);
  const resolveToModuleKey = buildModuleKeyResolver(toProposal.modules);

  const fromSequences = new Map(
    fromProposal.sequences.map((seq) => [
      canonicalSequenceKey(seq, resolveFromModuleKey),
      {
        item: seq,
        label: `${seq.code.value} — ${normalizeText(seq.title.value)}`,
        parentKey: resolveFromModuleKey(seq.moduleCode.value),
      },
    ]),
  );
  const toSequences = new Map(
    toProposal.sequences.map((seq) => [
      canonicalSequenceKey(seq, resolveToModuleKey),
      {
        item: seq,
        label: `${seq.code.value} — ${normalizeText(seq.title.value)}`,
        parentKey: resolveToModuleKey(seq.moduleCode.value),
      },
    ]),
  );

  const sequencesDiff = diffByKey(fromSequences, toSequences, (before, after) => {
    const diffs: FieldDiff[] = [];
    compareScalar(
      diffs,
      "title",
      normalizeText(before.title.value),
      normalizeText(after.title.value),
    );
    compareScalar(
      diffs,
      "plannedHours",
      before.plannedHours?.value ?? null,
      after.plannedHours?.value ?? null,
    );
    compareStringArray(
      diffs,
      "objectives",
      stringListValues(before.objectives),
      stringListValues(after.objectives),
    );
    compareStringArray(
      diffs,
      "competencyCodes",
      stringListValues(before.competencyCodes),
      stringListValues(after.competencyCodes),
    );
    return diffs;
  });

  const seancesDiff = diffByKey(
    indexSeances(fromProposal, resolveFromModuleKey),
    indexSeances(toProposal, resolveToModuleKey),
    (b, a) => {
      const diffs: FieldDiff[] = [];
      compareScalar(diffs, "title", b.title, a.title);
      compareScalar(diffs, "plannedMinutes", b.plannedMinutes, a.plannedMinutes);
      return diffs;
    },
  );

  const fromCompetencies = new Map(
    fromProposal.competencies.map((comp) => [
      `competency:${normalizeUpperKey(comp.code.value)}`,
      {
        item: comp,
        label: `${comp.code.value} — ${normalizeText(comp.description.value)}`,
        parentKey: comp.moduleNumber ? canonicalModuleKeyFromCode(comp.moduleNumber) : null,
      },
    ]),
  );
  const toCompetencies = new Map(
    toProposal.competencies.map((comp) => [
      `competency:${normalizeUpperKey(comp.code.value)}`,
      {
        item: comp,
        label: `${comp.code.value} — ${normalizeText(comp.description.value)}`,
        parentKey: comp.moduleNumber ? canonicalModuleKeyFromCode(comp.moduleNumber) : null,
      },
    ]),
  );

  const competenciesDiff = diffByKey(fromCompetencies, toCompetencies, (before, after) => {
    const diffs: FieldDiff[] = [];
    compareScalar(
      diffs,
      "description",
      normalizeText(before.description.value),
      normalizeText(after.description.value),
    );
    compareScalar(diffs, "origin", before.origin, after.origin);
    return diffs;
  });

  const fromCriteria = new Map(
    fromProposal.evaluationCriteria.map((crit) => [
      `criterion:${normalizeUpperKey(crit.code.value)}`,
      {
        item: crit,
        label: `${crit.code.value} — ${normalizeText(crit.description.value)}`,
        parentKey: crit.moduleNumber ? canonicalModuleKeyFromCode(crit.moduleNumber) : null,
      },
    ]),
  );
  const toCriteria = new Map(
    toProposal.evaluationCriteria.map((crit) => [
      `criterion:${normalizeUpperKey(crit.code.value)}`,
      {
        item: crit,
        label: `${crit.code.value} — ${normalizeText(crit.description.value)}`,
        parentKey: crit.moduleNumber ? canonicalModuleKeyFromCode(crit.moduleNumber) : null,
      },
    ]),
  );

  const criteriaDiff = diffByKey(fromCriteria, toCriteria, (before, after) => {
    const diffs: FieldDiff[] = [];
    compareScalar(
      diffs,
      "description",
      normalizeText(before.description.value),
      normalizeText(after.description.value),
    );
    return diffs;
  });

  const sourceVersionsDiff = diffSourceVersionSnapshots(
    options?.fromSources ?? [],
    options?.toSources ?? [],
  );

  const allKinds: DiffChangeKind[] = [
    totalChangeKind,
    ...modulesDiff.map((item) => item.changeKind),
    ...sequencesDiff.map((item) => item.changeKind),
    ...seancesDiff.map((item) => item.changeKind),
    ...competenciesDiff.map((item) => item.changeKind),
    ...criteriaDiff.map((item) => item.changeKind),
    ...sourceVersionsDiff.map((item) => item.changeKind),
  ];

  const summary = {
    addedCount: allKinds.filter((kind) => kind === "added").length,
    removedCount: allKinds.filter((kind) => kind === "removed").length,
    modifiedCount: allKinds.filter((kind) => kind === "modified").length,
    unchangedCount: allKinds.filter((kind) => kind === "unchanged").length,
  };

  return {
    officialTotalHours: {
      changeKind: totalChangeKind,
      before: fromTotal,
      after: toTotal,
    },
    modules: modulesDiff,
    sequences: sequencesDiff,
    seances: seancesDiff,
    competencies: competenciesDiff,
    evaluationCriteria: criteriaDiff,
    sourceVersions: sourceVersionsDiff,
    summary,
  };
}
