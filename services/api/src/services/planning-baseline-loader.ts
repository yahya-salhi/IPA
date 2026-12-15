import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import {
  affectedSessionRefSchema,
  curriculumProposalSchema,
  curriculumVersionStatusSchema,
  normalizeModuleNumber,
  type AffectedSessionRef,
  type AiRunWarning,
  type BaselineOfficialCompetency,
  type BaselineOfficialCriterion,
  type BaselineOfficialObjective,
  type CurriculumProposal,
  type CurriculumVersionStatus,
  type EmbeddingIdentity,
  type FormateurRetrievedChunk,
  type ProvenanceReference,
  type RetrievalBucketStatuses,
  type SessionDeliveryType,
  type SourceCategory,
  type TemplatePlanningBaseline,
} from "@ipa/contracts";
import type { Db } from "../db/client.js";
import {
  amendmentVersionCompatibilities,
  competencies,
  curriculumSourceLinks,
  curriculumVersionSources,
  curriculumVersions,
  evaluationCriteria,
  instructorAmendments,
  modules,
  seances,
  sequences,
  sessionTemplates,
  sourceChunks,
  sourceDocumentVersions,
  sourceDocuments,
  subjects,
} from "../db/schema.js";
import type { StructuredBaselineEntryForVerification } from "../domain/citation-verifier.js";
import {
  buildModuleKeyResolver,
  canonicalModuleKey,
  canonicalModuleKeyFromCode,
  canonicalSeanceKey,
} from "../domain/curriculum-diff.js";
import {
  describeEmbeddingMismatch,
  embeddingIdentitiesEqual,
} from "../domain/embedding-identity.js";
import { normalizeObjectiveStatement } from "../domain/pedagogical-plan-mapper.js";
import {
  evaluatePdmStructuredBaselineSufficiency,
  evaluateStage1EvidenceSufficiency,
} from "../domain/pedagogical-plan-validation.js";
import {
  matchesUnlockedSessionKeys,
  rankRetrievalCandidates,
  type RankedRetrievalScore,
  type RankingOptions,
} from "../domain/retrieval-ranking.js";
import { AppError, forbiddenError } from "../http/errors.js";
import type { AiEngineClient } from "../ports/ai-engine-client.js";
import {
  queryFormateurEnrichmentCandidates,
  queryFormateurRetrievalCandidates,
  type FormateurRetrievalCandidate,
} from "../repositories/formateur-retrieval-repository.js";
import {
  getManifestBySubjectId,
  markManifestReembedRequired,
} from "../repositories/source-index-repository.js";
import { extractManifestEmbeddingIdentity } from "./source-indexing-service.js";

/**
 * Ticket 08 — Decision D3 per-bucket retrieval topK budgets (ADR-03).
 * Upper bounds only — unused capacity NEVER transfers across buckets.
 */
export const STAGE1_RETRIEVAL_BUCKET_CAPS = {
  pdm: 6,
  guide_pedagogique: 5,
  guide_evaluation: 4,
  instructor_enrichment: 4,
} as const;

export const STAGE1_COMBINED_RETRIEVAL_CEILING = 19 as const;

const OFFICIAL_CATEGORY_ORDER: readonly SourceCategory[] = [
  "pdm",
  "guide_pedagogique",
  "guide_evaluation",
];

const MAX_STAGE1_QUERY_LENGTH = 1500;

export class Stage1SourceNotFoundError extends AppError {
  readonly warnings: readonly AiRunWarning[];

  constructor(message: string, warnings: readonly AiRunWarning[]) {
    super(409, "SOURCE_NOT_FOUND", message);
    this.name = "Stage1SourceNotFoundError";
    this.warnings = warnings;
  }
}

export interface BuildTemplatePlanningBaselineInput {
  sessionTemplateId: string;
}

export interface PlanStage1ContextDeps {
  db: Db;
  aiEngineClient: AiEngineClient;
}

export interface AssemblePlanStage1ContextInput {
  actorId: string;
  subjectId: string;
  curriculumVersionId: string;
  sessionTemplateId: string;
  includeEnrichment: boolean;
  signal?: AbortSignal;
  embedTimeoutMs?: number;
  rankingOptions?: Omit<RankingOptions, "topK">;
}

export interface PlanEnrichmentCompatibilityBinding {
  amendmentId: string;
  compatibilityId: string;
}

export interface PlanEnrichmentAuthorizationSnapshot {
  scopedAmendmentIds: string[];
  compatibilityBindings: PlanEnrichmentCompatibilityBinding[];
}

export interface PlanTemplateContextSnapshot {
  id: string;
  code: string;
  title: string;
  description: string | null;
  plannedMinutes: number;
  deliveryType: SessionDeliveryType;
}

export interface PlanBaselineRefsSnapshot {
  moduleBaselineRef: string;
  sequenceBaselineRef: string;
  seanceBaselineRef: string | null;
}

/**
 * Immutable Checkpoint #1 (`context_snapshot_assembled`, `checkpoint_order = 1`) payload.
 *
 * Every top-level and nested JSON key path matches Migration `0013`
 * (`ipa_internal.lock_and_verify_plan_stage5_context` and
 * `public.enforce_plan_run_source_snapshot_membership`) verbatim.
 */
export interface PlanStage1ContextSnapshot {
  subjectId: string;
  curriculumVersionId: string;
  sessionTemplateId: string;
  includeEnrichment: boolean;
  enrichmentAuthorization: PlanEnrichmentAuthorizationSnapshot;
  templateContext: PlanTemplateContextSnapshot;
  planningBaseline: TemplatePlanningBaseline;
  baselineRefs: PlanBaselineRefsSnapshot;
  structuredBaselineEntries: StructuredBaselineEntryForVerification[];
  authoritativePdmPlannedMinutes: number | null;
  pdmStructuredBaselineAvailable: boolean;
  retrievalBucketStatuses: RetrievalBucketStatuses;
  manifestId: string;
  manifestGeneration: number;
  embeddingIdentity: EmbeddingIdentity;
  warnings: AiRunWarning[];
  retrievedChunks: FormateurRetrievedChunk[];
}

interface LoadedTemplateHierarchy {
  template: {
    id: string;
    subjectId: string;
    curriculumVersionId: string;
    sequenceId: string;
    sourceSeanceId: string | null;
    code: string;
    title: string;
    description: string | null;
    plannedMinutes: number;
    deliveryType: SessionDeliveryType;
  };
  subject: {
    id: string;
    createdBy: string;
    code: string;
    name: string;
  };
  curriculumVersion: {
    id: string;
    versionNumber: number;
    status: CurriculumVersionStatus;
    proposalJson: unknown;
  };
  module: {
    id: string;
    moduleNumber: string | null;
    normalizedModuleNumber: string | null;
    code: string;
    title: string;
    plannedHours: number | null;
    sortOrder: number;
  };
  sequence: {
    id: string;
    code: string;
    title: string;
    plannedHours: number | null;
    sortOrder: number;
  };
  sourceSeance: {
    id: string;
    title: string;
    plannedMinutes: number;
    sortOrder: number;
  } | null;
}

export type LoadedPlanningBaselineDb = Pick<Db, "select">;

export type LoadedPlanningBaselineBundle = {
  hierarchy: LoadedTemplateHierarchy;
  planningBaseline: TemplatePlanningBaseline;
  baselineRefs: PlanBaselineRefsSnapshot;
  structuredBaselineEntries: StructuredBaselineEntryForVerification[];
  hasTraceableModuleAndSequenceProvenance: boolean;
  authoritativePdmPlannedMinutes: number | null;
  structuralScopeKeys: Set<string>;
};

type ActiveBucketKey =
  | "pdm"
  | "guide_pedagogique"
  | "guide_evaluation"
  | "instructor_enrichment";

function normalizeUpper(value: string): string {
  return value.trim().replace(/\s+/g, " ").toUpperCase();
}

function sanitizeBaselineKeyPart(value: string, fallback: string): string {
  const cleaned = value
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^A-Za-z0-9._:-]/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 120) : fallback;
}

function matchesModuleIdentifier(
  rawModuleIdentifier: string | undefined,
  mod: LoadedTemplateHierarchy["module"],
): boolean {
  if (!rawModuleIdentifier || !rawModuleIdentifier.trim()) {
    return false;
  }
  const candidateUpper = normalizeUpper(rawModuleIdentifier);
  if (candidateUpper === normalizeUpper(mod.code)) {
    return true;
  }
  if (mod.moduleNumber && candidateUpper === normalizeUpper(mod.moduleNumber)) {
    return true;
  }
  const candidateNorm = normalizeModuleNumber(rawModuleIdentifier);
  const modNorm =
    mod.normalizedModuleNumber ??
    normalizeModuleNumber(mod.moduleNumber ?? mod.code);
  if (candidateNorm && modNorm && candidateNorm === modNorm) {
    return true;
  }
  return false;
}

function buildModuleCanonicalKeys(mod: LoadedTemplateHierarchy["module"]): string[] {
  const keys = new Set<string>();
  keys.add(
    canonicalModuleKeyFromCode(
      mod.moduleNumber ?? mod.code,
      mod.normalizedModuleNumber ?? undefined,
    ),
  );
  keys.add(canonicalModuleKeyFromCode(mod.code));
  return Array.from(keys);
}

function buildTemplateStructuralScopeKeys(hierarchy: LoadedTemplateHierarchy): Set<string> {
  const scopeKeys = new Set<string>();
  const modKeys = buildModuleCanonicalKeys(hierarchy.module);
  const seqCodeUpper = normalizeUpper(hierarchy.sequence.code);

  for (const modKey of modKeys) {
    scopeKeys.add(modKey);
    const seqKey = `${modKey}|sequence:${seqCodeUpper}`;
    scopeKeys.add(seqKey);
    if (hierarchy.sourceSeance) {
      scopeKeys.add(canonicalSeanceKey(seqKey, hierarchy.sourceSeance.title, 0));
    }
  }

  return scopeKeys;
}

function matchesTemplateAffectedSessions(
  affectedSessions: readonly AffectedSessionRef[],
  sessionTemplateId: string,
  structuralScopeKeys: ReadonlySet<string>,
): boolean {
  if (affectedSessions.length === 0) {
    return false;
  }
  const targetTemplateUpper = sessionTemplateId.trim().toUpperCase();

  for (const ref of affectedSessions) {
    if (ref.sessionTemplateId !== undefined) {
      if (ref.sessionTemplateId.trim().toUpperCase() === targetTemplateUpper) {
        return true;
      }
      // Explicitly pinned to a different session template — never widen via structural key.
      continue;
    }
    if (matchesUnlockedSessionKeys([ref], structuralScopeKeys)) {
      return true;
    }
  }

  return false;
}

function dedupeProvenanceReferences(
  refs: readonly ProvenanceReference[],
): ProvenanceReference[] {
  const seen = new Set<string>();
  const result: ProvenanceReference[] = [];
  for (const ref of refs) {
    const key = `${ref.documentVersionId}|${ref.location.trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      documentId: ref.documentId,
      documentVersionId: ref.documentVersionId,
      location: ref.location.trim(),
    });
  }
  return result;
}

async function loadTemplateHierarchy(
  db: LoadedPlanningBaselineDb,
  sessionTemplateId: string,
): Promise<LoadedTemplateHierarchy | null> {
  const rows = await db
    .select({
      templateId: sessionTemplates.id,
      templateSubjectId: sessionTemplates.subjectId,
      templateCurriculumVersionId: sessionTemplates.curriculumVersionId,
      templateSequenceId: sessionTemplates.sequenceId,
      templateSourceSeanceId: sessionTemplates.sourceSeanceId,
      templateCode: sessionTemplates.code,
      templateTitle: sessionTemplates.title,
      templateDescription: sessionTemplates.description,
      templatePlannedMinutes: sessionTemplates.plannedMinutes,
      templateDeliveryType: sessionTemplates.deliveryType,
      subjectId: subjects.id,
      subjectCreatedBy: subjects.createdBy,
      subjectCode: subjects.code,
      subjectName: subjects.name,
      cvId: curriculumVersions.id,
      cvVersionNumber: curriculumVersions.versionNumber,
      cvStatus: curriculumVersions.status,
      cvProposalJson: curriculumVersions.proposalJson,
      moduleId: modules.id,
      moduleNumber: modules.moduleNumber,
      moduleNormalizedNumber: modules.normalizedModuleNumber,
      moduleCode: modules.code,
      moduleTitle: modules.title,
      modulePlannedHours: modules.plannedHours,
      moduleSortOrder: modules.sortOrder,
      sequenceId: sequences.id,
      sequenceCode: sequences.code,
      sequenceTitle: sequences.title,
      sequencePlannedHours: sequences.plannedHours,
      sequenceSortOrder: sequences.sortOrder,
      seanceId: seances.id,
      seanceTitle: seances.title,
      seancePlannedMinutes: seances.plannedMinutes,
      seanceSortOrder: seances.sortOrder,
    })
    .from(sessionTemplates)
    .innerJoin(subjects, eq(sessionTemplates.subjectId, subjects.id))
    .innerJoin(
      curriculumVersions,
      eq(sessionTemplates.curriculumVersionId, curriculumVersions.id),
    )
    .innerJoin(sequences, eq(sessionTemplates.sequenceId, sequences.id))
    .innerJoin(modules, eq(sequences.moduleId, modules.id))
    .leftJoin(seances, eq(sessionTemplates.sourceSeanceId, seances.id))
    .where(eq(sessionTemplates.id, sessionTemplateId))
    .limit(1);

  const row = rows[0];
  if (!row) {
    return null;
  }

  const parsedStatus = curriculumVersionStatusSchema.safeParse(row.cvStatus);
  if (!parsedStatus.success) {
    throw new AppError(
      500,
      "INTERNAL_ERROR",
      "Statut de version de curriculum invalide en base de données.",
    );
  }

  return {
    template: {
      id: row.templateId,
      subjectId: row.templateSubjectId,
      curriculumVersionId: row.templateCurriculumVersionId,
      sequenceId: row.templateSequenceId,
      sourceSeanceId: row.templateSourceSeanceId,
      code: row.templateCode,
      title: row.templateTitle,
      description: row.templateDescription,
      plannedMinutes: row.templatePlannedMinutes,
      deliveryType: row.templateDeliveryType,
    },
    subject: {
      id: row.subjectId,
      createdBy: row.subjectCreatedBy,
      code: row.subjectCode,
      name: row.subjectName,
    },
    curriculumVersion: {
      id: row.cvId,
      versionNumber: row.cvVersionNumber,
      status: parsedStatus.data,
      proposalJson: row.cvProposalJson,
    },
    module: {
      id: row.moduleId,
      moduleNumber: row.moduleNumber,
      normalizedModuleNumber: row.moduleNormalizedNumber,
      code: row.moduleCode,
      title: row.moduleTitle,
      plannedHours: row.modulePlannedHours,
      sortOrder: row.moduleSortOrder,
    },
    sequence: {
      id: row.sequenceId,
      code: row.sequenceCode,
      title: row.sequenceTitle,
      plannedHours: row.sequencePlannedHours,
      sortOrder: row.sequenceSortOrder,
    },
    sourceSeance:
      row.seanceId !== null &&
      row.seanceTitle !== null &&
      row.seancePlannedMinutes !== null &&
      row.seanceSortOrder !== null
        ? {
            id: row.seanceId,
            title: row.seanceTitle,
            plannedMinutes: row.seancePlannedMinutes,
            sortOrder: row.seanceSortOrder,
          }
        : null,
  };
}

function locateProposalModuleIndex(
  proposal: CurriculumProposal,
  mod: LoadedTemplateHierarchy["module"],
): number | null {
  const bySortOrder = proposal.modules[mod.sortOrder];
  if (
    bySortOrder &&
    (normalizeUpper(bySortOrder.code.value) === normalizeUpper(mod.code) ||
      matchesModuleIdentifier(bySortOrder.moduleNumber?.value ?? bySortOrder.code.value, mod))
  ) {
    return mod.sortOrder;
  }

  const targetKeys = new Set(buildModuleCanonicalKeys(mod));
  for (let i = 0; i < proposal.modules.length; i += 1) {
    const candidate = proposal.modules[i];
    if (!candidate) continue;
    if (
      normalizeUpper(candidate.code.value) === normalizeUpper(mod.code) ||
      targetKeys.has(canonicalModuleKey(candidate))
    ) {
      return i;
    }
  }
  return null;
}

function locateProposalSequenceIndex(
  proposal: CurriculumProposal,
  mod: LoadedTemplateHierarchy["module"],
  seq: LoadedTemplateHierarchy["sequence"],
): number | null {
  const resolveModuleKey = buildModuleKeyResolver(proposal.modules);
  const targetModKeys = new Set(buildModuleCanonicalKeys(mod));
  const targetSeqCode = normalizeUpper(seq.code);

  const matchesSeq = (candidate: CurriculumProposal["sequences"][number]): boolean => {
    if (normalizeUpper(candidate.code.value) !== targetSeqCode) {
      return false;
    }
    const resolvedModKey = resolveModuleKey(candidate.moduleCode.value);
    return (
      targetModKeys.has(resolvedModKey) ||
      matchesModuleIdentifier(candidate.moduleCode.value, mod)
    );
  };

  const bySortOrder = proposal.sequences[seq.sortOrder];
  if (bySortOrder && matchesSeq(bySortOrder)) {
    return seq.sortOrder;
  }

  for (let i = 0; i < proposal.sequences.length; i += 1) {
    const candidate = proposal.sequences[i];
    if (candidate && matchesSeq(candidate)) {
      return i;
    }
  }
  return null;
}

async function loadPlanningBaselineBundle(
  db: LoadedPlanningBaselineDb,
  hierarchy: LoadedTemplateHierarchy,
): Promise<LoadedPlanningBaselineBundle> {
  const cvId = hierarchy.curriculumVersion.id;
  const subjectId = hierarchy.subject.id;

  const [versionSourceRows, officialCompetencyRows, evaluationCriterionRows, sourceLinkRows] =
    await Promise.all([
      db
        .select({
          documentVersionId: sourceDocumentVersions.id,
          documentId: sourceDocuments.id,
          category: sourceDocuments.category,
        })
        .from(curriculumVersionSources)
        .innerJoin(
          sourceDocumentVersions,
          eq(curriculumVersionSources.sourceDocumentVersionId, sourceDocumentVersions.id),
        )
        .innerJoin(sourceDocuments, eq(sourceDocumentVersions.documentId, sourceDocuments.id))
        .where(eq(curriculumVersionSources.curriculumVersionId, cvId)),
      db
        .select({
          id: competencies.id,
          code: competencies.code,
          description: competencies.description,
        })
        .from(competencies)
        .where(
          and(
            eq(competencies.curriculumVersionId, cvId),
            eq(competencies.subjectId, subjectId),
            eq(competencies.origin, "official"),
          ),
        )
        .orderBy(asc(competencies.code), asc(competencies.id)),
      db
        .select({
          id: evaluationCriteria.id,
          code: evaluationCriteria.code,
          description: evaluationCriteria.description,
        })
        .from(evaluationCriteria)
        .where(eq(evaluationCriteria.curriculumVersionId, cvId))
        .orderBy(asc(evaluationCriteria.code), asc(evaluationCriteria.id)),
      db
        .select({
          fieldPath: curriculumSourceLinks.fieldPath,
          documentVersionId: curriculumSourceLinks.documentVersionId,
          location: curriculumSourceLinks.location,
        })
        .from(curriculumSourceLinks)
        .where(eq(curriculumSourceLinks.curriculumVersionId, cvId)),
    ]);

  const docVersionToDocId = new Map<string, string>();
  const docVersionToCategory = new Map<string, SourceCategory>();
  const presentCategories = new Set<SourceCategory>();
  for (const src of versionSourceRows) {
    docVersionToDocId.set(src.documentVersionId, src.documentId);
    docVersionToCategory.set(src.documentVersionId, src.category);
    presentCategories.add(src.category);
  }
  const availableOfficialCategories = OFFICIAL_CATEGORY_ORDER.filter((cat) =>
    presentCategories.has(cat),
  );

  const linksByFieldPath = new Map<string, ProvenanceReference[]>();
  for (const link of sourceLinkRows) {
    const documentId = docVersionToDocId.get(link.documentVersionId);
    if (!documentId) continue;
    const list = linksByFieldPath.get(link.fieldPath) ?? [];
    list.push({
      documentId,
      documentVersionId: link.documentVersionId,
      location: link.location,
    });
    linksByFieldPath.set(link.fieldPath, list);
  }

  const parsedProposal = curriculumProposalSchema.safeParse(
    hierarchy.curriculumVersion.proposalJson,
  );
  const proposal = parsedProposal.success ? parsedProposal.data : null;

  const proposalModuleIndex = proposal
    ? locateProposalModuleIndex(proposal, hierarchy.module)
    : null;
  const proposalSequenceIndex = proposal
    ? locateProposalSequenceIndex(proposal, hierarchy.module, hierarchy.sequence)
    : null;
  const proposalModule =
    proposal !== null && proposalModuleIndex !== null
      ? (proposal.modules[proposalModuleIndex] ?? null)
      : null;
  const proposalSequence =
    proposal !== null && proposalSequenceIndex !== null
      ? (proposal.sequences[proposalSequenceIndex] ?? null)
      : null;

  // Traceable module & sequence provenance check (ADR-03 §3.2)
  const modulePrefix = proposalModuleIndex !== null ? `modules[${proposalModuleIndex}].` : null;
  const sequencePrefix =
    proposalSequenceIndex !== null ? `sequences[${proposalSequenceIndex}].` : null;

  const moduleSourceRefs: ProvenanceReference[] = [];
  const sequenceSourceRefs: ProvenanceReference[] = [];
  for (const link of sourceLinkRows) {
    const documentId = docVersionToDocId.get(link.documentVersionId);
    if (!documentId) continue;
    const ref: ProvenanceReference = {
      documentId,
      documentVersionId: link.documentVersionId,
      location: link.location,
    };
    if (modulePrefix !== null && link.fieldPath.startsWith(modulePrefix)) {
      moduleSourceRefs.push(ref);
    }
    if (sequencePrefix !== null && link.fieldPath.startsWith(sequencePrefix)) {
      sequenceSourceRefs.push(ref);
    }
  }
  const hasTraceableModuleAndSequenceProvenance =
    moduleSourceRefs.length > 0 && sequenceSourceRefs.length > 0;

  // 1. Official objectives scoped strictly to parent sequence + parent module (ADR-10 C1)
  const officialObjectives: BaselineOfficialObjective[] = [];
  const seenNormalizedObjectiveTexts = new Set<string>();

  if (proposalSequence !== null && proposalSequenceIndex !== null) {
    for (let objIdx = 0; objIdx < proposalSequence.objectives.length; objIdx += 1) {
      const obj = proposalSequence.objectives[objIdx];
      if (!obj) continue;
      const trimmed = obj.value.trim();
      if (!trimmed) continue;
      const normalized = normalizeObjectiveStatement(trimmed);
      if (seenNormalizedObjectiveTexts.has(normalized)) continue;
      seenNormalizedObjectiveTexts.add(normalized);

      const fieldPath = `sequences[${proposalSequenceIndex}].objectives[${objIdx}]`;
      const sourceReferences = dedupeProvenanceReferences([
        ...obj.references,
        ...(linksByFieldPath.get(fieldPath) ?? []),
      ]);
      officialObjectives.push({
        baselineRef: `baseline:objective:sequence:${proposalSequenceIndex}:${objIdx}`,
        baselineKind: "objective",
        origin: "official",
        scope: "sequence",
        officialText: trimmed,
        sourceReferences,
      });
    }
  }

  if (proposalModule !== null && proposalModuleIndex !== null) {
    for (let objIdx = 0; objIdx < proposalModule.objectives.length; objIdx += 1) {
      const obj = proposalModule.objectives[objIdx];
      if (!obj) continue;
      const trimmed = obj.value.trim();
      if (!trimmed) continue;
      const normalized = normalizeObjectiveStatement(trimmed);
      if (seenNormalizedObjectiveTexts.has(normalized)) continue;
      seenNormalizedObjectiveTexts.add(normalized);

      const fieldPath = `modules[${proposalModuleIndex}].objectives[${objIdx}]`;
      const sourceReferences = dedupeProvenanceReferences([
        ...obj.references,
        ...(linksByFieldPath.get(fieldPath) ?? []),
      ]);
      officialObjectives.push({
        baselineRef: `baseline:objective:module:${proposalModuleIndex}:${objIdx}`,
        baselineKind: "objective",
        origin: "official",
        scope: "module",
        officialText: trimmed,
        sourceReferences,
      });
    }
  }

  // 2. Official competencies scoped to template's sequence/module (excluding unrelated-only & instructor_defined)
  const targetSequenceCompCodes = new Set<string>();
  const otherSequenceCompCodes = new Set<string>();
  const targetModuleCompCodes = new Set<string>();
  const otherModuleCompCodes = new Set<string>();
  const compProposalModuleBinding = new Map<string, "target" | "other">();

  if (proposal !== null) {
    proposal.sequences.forEach((seq, idx) => {
      const targetSet =
        idx === proposalSequenceIndex ? targetSequenceCompCodes : otherSequenceCompCodes;
      for (const codeRef of seq.competencyCodes) {
        targetSet.add(normalizeUpper(codeRef.value));
      }
    });

    proposal.modules.forEach((mod, idx) => {
      const targetSet =
        idx === proposalModuleIndex ? targetModuleCompCodes : otherModuleCompCodes;
      for (const codeRef of mod.competencyCodes) {
        targetSet.add(normalizeUpper(codeRef.value));
      }
    });

    for (const comp of proposal.competencies) {
      if (comp.origin !== "official" || !comp.moduleNumber) continue;
      const codeKey = normalizeUpper(comp.code.value);
      const isTarget = matchesModuleIdentifier(comp.moduleNumber, hierarchy.module);
      const existing = compProposalModuleBinding.get(codeKey);
      if (isTarget || existing === undefined) {
        compProposalModuleBinding.set(codeKey, isTarget ? "target" : "other");
      }
    }
  }

  const scopedCompetencyRows = officialCompetencyRows.filter((row) => {
    const codeKey = normalizeUpper(row.code);
    if (targetSequenceCompCodes.has(codeKey)) return true;
    if (otherSequenceCompCodes.has(codeKey) && !targetModuleCompCodes.has(codeKey)) return false;
    if (targetModuleCompCodes.has(codeKey)) return true;
    if (otherModuleCompCodes.has(codeKey)) return false;
    if (compProposalModuleBinding.get(codeKey) === "other") return false;
    return true;
  });

  const usedCompRefs = new Set<string>();
  const officialCompetenciesWithRow: Array<{
    dto: BaselineOfficialCompetency;
    entityId: string;
  }> = scopedCompetencyRows.map((row) => {
    const baseRef = `baseline:competency:${sanitizeBaselineKeyPart(row.code, row.id)}`;
    const baselineRef = usedCompRefs.has(baseRef) ? `${baseRef}:${row.id}` : baseRef;
    usedCompRefs.add(baselineRef);
    return {
      entityId: row.id,
      dto: {
        baselineRef,
        baselineKind: "competency",
        origin: "official",
        code: row.code,
        description: row.description,
      },
    };
  });

  // 3. Official evaluation criteria scoped to template's module (excluding unrelated-only modules)
  const targetModuleCriteriaCodes = new Set<string>();
  const otherModuleCriteriaCodes = new Set<string>();
  const critProposalModuleBinding = new Map<string, "target" | "other">();

  if (proposal !== null) {
    proposal.modules.forEach((mod, idx) => {
      const targetSet =
        idx === proposalModuleIndex ? targetModuleCriteriaCodes : otherModuleCriteriaCodes;
      for (const codeRef of mod.evaluationCriteriaCodes) {
        targetSet.add(normalizeUpper(codeRef.value));
      }
    });

    for (const crit of proposal.evaluationCriteria) {
      if (!crit.moduleNumber) continue;
      const codeKey = normalizeUpper(crit.code.value);
      const isTarget = matchesModuleIdentifier(crit.moduleNumber, hierarchy.module);
      const existing = critProposalModuleBinding.get(codeKey);
      if (isTarget || existing === undefined) {
        critProposalModuleBinding.set(codeKey, isTarget ? "target" : "other");
      }
    }
  }

  const scopedCriteriaRows = evaluationCriterionRows.filter((row) => {
    const codeKey = normalizeUpper(row.code);
    if (targetModuleCriteriaCodes.has(codeKey)) return true;
    if (otherModuleCriteriaCodes.has(codeKey)) return false;
    if (critProposalModuleBinding.get(codeKey) === "other") return false;
    return true;
  });

  const usedCritRefs = new Set<string>();
  const officialCriteriaWithRow: Array<{
    dto: BaselineOfficialCriterion;
    entityId: string;
  }> = scopedCriteriaRows.map((row) => {
    const baseRef = `baseline:criterion:${sanitizeBaselineKeyPart(row.code, row.id)}`;
    const baselineRef = usedCritRefs.has(baseRef) ? `${baseRef}:${row.id}` : baseRef;
    usedCritRefs.add(baselineRef);
    return {
      entityId: row.id,
      dto: {
        baselineRef,
        baselineKind: "criterion",
        origin: "official",
        code: row.code,
        description: row.description,
      },
    };
  });

  // 4. Authoritative PDM planned minutes (ADR-06 three-way duration rule #2)
  let authoritativePdmPlannedMinutes: number | null = null;
  const seanceSourceRefs: ProvenanceReference[] = [];
  if (hierarchy.sourceSeance !== null && proposalSequence !== null && proposalSequenceIndex !== null) {
    const seanceAtSortOrder = proposalSequence.seances[hierarchy.sourceSeance.sortOrder];
    const seanceIdx =
      seanceAtSortOrder !== undefined &&
      normalizeUpper(seanceAtSortOrder.title.value) === normalizeUpper(hierarchy.sourceSeance.title)
        ? hierarchy.sourceSeance.sortOrder
        : proposalSequence.seances.findIndex(
            (s) =>
              normalizeUpper(s.title.value) === normalizeUpper(hierarchy.sourceSeance!.title),
          );

    if (seanceIdx >= 0) {
      const proposalSeance = proposalSequence.seances[seanceIdx];
      const plannedMinutesPath = `sequences[${proposalSequenceIndex}].seances[${seanceIdx}].plannedMinutes`;
      const titlePath = `sequences[${proposalSequenceIndex}].seances[${seanceIdx}].title`;

      const durationRefs = dedupeProvenanceReferences([
        ...(proposalSeance?.plannedMinutes.references ?? []),
        ...(linksByFieldPath.get(plannedMinutesPath) ?? []),
      ]);
      const titleRefs = dedupeProvenanceReferences([
        ...(proposalSeance?.title.references ?? []),
        ...(linksByFieldPath.get(titlePath) ?? []),
      ]);
      seanceSourceRefs.push(...dedupeProvenanceReferences([...titleRefs, ...durationRefs]));

      const hasPdmDurationBacking = durationRefs.some(
        (ref) => docVersionToCategory.get(ref.documentVersionId) === "pdm",
      );
      if (hasPdmDurationBacking && hierarchy.sourceSeance.plannedMinutes > 0) {
        authoritativePdmPlannedMinutes = hierarchy.sourceSeance.plannedMinutes;
      }
    }
  }

  const approvedTotalsHours =
    proposal?.approvedTotalsHours && proposal.approvedTotalsHours.value > 0
      ? proposal.approvedTotalsHours.value
      : null;

  const planningBaseline: TemplatePlanningBaseline = {
    origin: "official",
    curriculumVersionId: cvId,
    curriculumVersionNumber: hierarchy.curriculumVersion.versionNumber,
    curriculumVersionStatus: hierarchy.curriculumVersion.status,
    moduleId: hierarchy.module.id,
    moduleCode: hierarchy.module.code,
    moduleTitle: hierarchy.module.title,
    modulePlannedHours: hierarchy.module.plannedHours,
    sequenceId: hierarchy.sequence.id,
    sequenceCode: hierarchy.sequence.code,
    sequenceTitle: hierarchy.sequence.title,
    sequencePlannedHours: hierarchy.sequence.plannedHours,
    sourceSeanceId: hierarchy.sourceSeance?.id ?? null,
    sourceSeanceTitle: hierarchy.sourceSeance?.title ?? null,
    sourceSeancePlannedMinutes: hierarchy.sourceSeance?.plannedMinutes ?? null,
    approvedTotalsHours,
    availableOfficialCategories,
    officialObjectives,
    officialCompetencies: officialCompetenciesWithRow.map((entry) => entry.dto),
    officialEvaluationCriteria: officialCriteriaWithRow.map((entry) => entry.dto),
  };

  const baselineRefs: PlanBaselineRefsSnapshot = {
    moduleBaselineRef: `baseline:module:${sanitizeBaselineKeyPart(hierarchy.module.code, hierarchy.module.id)}`,
    sequenceBaselineRef: `baseline:sequence:${sanitizeBaselineKeyPart(hierarchy.sequence.code, hierarchy.sequence.id)}`,
    seanceBaselineRef: hierarchy.sourceSeance
      ? `baseline:seance:${hierarchy.sourceSeance.id}`
      : null,
  };

  const structuredBaselineEntries: StructuredBaselineEntryForVerification[] = [
    {
      baselineRef: baselineRefs.moduleBaselineRef,
      baselineKind: "module",
      origin: "official",
      curriculumVersionId: cvId,
      entityId: hierarchy.module.id,
      officialText: `${hierarchy.module.code} — ${hierarchy.module.title}`,
      sourceReferences: dedupeProvenanceReferences(moduleSourceRefs),
    },
    {
      baselineRef: baselineRefs.sequenceBaselineRef,
      baselineKind: "sequence",
      origin: "official",
      curriculumVersionId: cvId,
      entityId: hierarchy.sequence.id,
      officialText: `${hierarchy.sequence.code} — ${hierarchy.sequence.title}`,
      sourceReferences: dedupeProvenanceReferences(sequenceSourceRefs),
    },
  ];

  if (hierarchy.sourceSeance !== null && baselineRefs.seanceBaselineRef !== null) {
    structuredBaselineEntries.push({
      baselineRef: baselineRefs.seanceBaselineRef,
      baselineKind: "seance",
      origin: "official",
      curriculumVersionId: cvId,
      entityId: hierarchy.sourceSeance.id,
      officialText: hierarchy.sourceSeance.title,
      sourceReferences: dedupeProvenanceReferences(seanceSourceRefs),
    });
  }

  for (const obj of officialObjectives) {
    structuredBaselineEntries.push({
      baselineRef: obj.baselineRef,
      baselineKind: "objective",
      origin: "official",
      curriculumVersionId: cvId,
      entityId: obj.scope === "sequence" ? hierarchy.sequence.id : hierarchy.module.id,
      officialText: obj.officialText,
      sourceReferences: obj.sourceReferences,
    });
  }

  for (const comp of officialCompetenciesWithRow) {
    structuredBaselineEntries.push({
      baselineRef: comp.dto.baselineRef,
      baselineKind: "competency",
      origin: "official",
      curriculumVersionId: cvId,
      entityId: comp.entityId,
      officialText: `${comp.dto.code} : ${comp.dto.description}`,
    });
  }

  for (const crit of officialCriteriaWithRow) {
    structuredBaselineEntries.push({
      baselineRef: crit.dto.baselineRef,
      baselineKind: "criterion",
      origin: "official",
      curriculumVersionId: cvId,
      entityId: crit.entityId,
      isApprovedEvaluationCriterion: hierarchy.curriculumVersion.status === "approved",
      officialText: `${crit.dto.code} : ${crit.dto.description}`,
    });
  }

  return {
    hierarchy,
    planningBaseline,
    baselineRefs,
    structuredBaselineEntries,
    hasTraceableModuleAndSequenceProvenance,
    authoritativePdmPlannedMinutes,
    structuralScopeKeys: buildTemplateStructuralScopeKeys(hierarchy),
  };
}

function formatDeliveryTypeLabel(deliveryType: SessionDeliveryType): string {
  switch (deliveryType) {
    case "theoretical":
      return "théorique";
    case "practical":
      return "pratique";
    case "mixed":
      return "mixte";
  }
}

function truncateQuery(text: string): string {
  const normalized = text.trim().replace(/\s+/g, " ");
  return normalized.length > MAX_STAGE1_QUERY_LENGTH
    ? normalized.slice(0, MAX_STAGE1_QUERY_LENGTH).trim()
    : normalized;
}

function buildRoleTailoredFrenchQuery(
  bucket: ActiveBucketKey,
  bundle: LoadedPlanningBaselineBundle,
): string {
  const { hierarchy, planningBaseline } = bundle;
  const deliveryLabel = formatDeliveryTypeLabel(hierarchy.template.deliveryType);
  const compCodes = planningBaseline.officialCompetencies.map((c) => c.code).join(", ");
  const criteriaCodes = planningBaseline.officialEvaluationCriteria.map((c) => c.code).join(", ");
  const objSummary = planningBaseline.officialObjectives
    .slice(0, 4)
    .map((o) => o.officialText)
    .join(" ; ");
  const seancePart = planningBaseline.sourceSeanceTitle
    ? ` — Séance officielle : ${planningBaseline.sourceSeanceTitle}`
    : "";
  const unitAnchor = `${planningBaseline.moduleCode} ${planningBaseline.moduleTitle} — ${planningBaseline.sequenceCode} ${planningBaseline.sequenceTitle}${seancePart} — ${hierarchy.template.title} (${deliveryLabel})`;

  switch (bucket) {
    case "pdm":
      return truncateQuery(
        `Programme d'études exigences officielles compétences objectifs d'apprentissage durée : ${unitAnchor}.${
          compCodes ? ` Compétences : ${compCodes}.` : ""
        }${objSummary ? ` Objectifs : ${objSummary}.` : ""}`,
      );
    case "guide_pedagogique":
      return truncateQuery(
        `Guide pédagogique méthodes pédagogiques structure de séance activités d'apprentissage démarches d'enseignement : ${unitAnchor}.${
          objSummary ? ` Objectifs : ${objSummary}.` : ""
        }`,
      );
    case "guide_evaluation":
      return truncateQuery(
        `Guide d'évaluation modalités d'évaluation critères d'évaluation évaluation formative preuves observables : ${unitAnchor}.${
          criteriaCodes ? ` Critères : ${criteriaCodes}.` : ""
        }${compCodes ? ` Compétences : ${compCodes}.` : ""}`,
      );
    case "instructor_enrichment":
      return truncateQuery(
        `Enrichissements et adaptations du formateur exemples contexte local activités complémentaires : ${unitAnchor}.${
          compCodes ? ` Compétences : ${compCodes}.` : ""
        }`,
      );
  }
}

function toFormateurRetrievedChunk(
  item: FormateurRetrievalCandidate & RankedRetrievalScore,
): FormateurRetrievedChunk {
  return {
    chunkId: item.chunkId,
    subjectId: item.subjectId,
    curriculumVersionId: item.curriculumVersionId,
    origin: item.origin,
    sourceKind: item.sourceKind,
    visibility: item.visibility,
    documentVersionId: item.documentVersionId,
    documentCategory: item.documentCategory,
    amendmentId: item.amendmentId,
    amendmentKind: item.amendmentKind,
    pinnedCurriculumVersionId: item.pinnedCurriculumVersionId,
    enrichmentCompatibilityConfirmed: item.enrichmentCompatibilityConfirmed,
    chunkIndex: item.chunkIndex,
    elementKind: item.elementKind,
    pageNumber: item.pageNumber,
    section: item.section,
    location: item.location,
    content: item.content,
    contentSha256: item.contentSha256,
    embeddingIdentity: item.embeddingIdentity,
    vectorScore: item.vectorScore,
    lexicalScore: item.lexicalScore,
    exactCodeBoost: item.exactCodeBoost,
    combinedScore: item.combinedScore,
  };
}

/**
 * Loads the complete single-sourced official planning baseline bundle (including
 * `planningBaseline`, `structuredBaselineEntries`, and `authoritativePdmPlannedMinutes`)
 * for a `session_template`, callable inside either a read connection or an active DB transaction.
 */
export async function loadTemplatePlanningBaselineBundle(
  db: LoadedPlanningBaselineDb,
  input: BuildTemplatePlanningBaselineInput,
): Promise<LoadedPlanningBaselineBundle> {
  const hierarchy = await loadTemplateHierarchy(db, input.sessionTemplateId);
  if (!hierarchy) {
    throw forbiddenError();
  }
  return loadPlanningBaselineBundle(db, hierarchy);
}

/**
 * Single-sourced canonical official-only server baseline projection (ADR-10 Decision 4 C1).
 *
 * Shared identically by Stage 1 Checkpoint #1 (`assemblePlanStage1Context`, Slice 4A)
 * and `GET /api/session-templates/:sessionId` (Slice 4B) so backend-issued
 * `baseline:objective:*` keys and official vocabularies are never duplicated.
 *
 * Supports both `approved` and historical read-only `superseded` curriculum versions.
 * Contains ZERO `instructor_amendments` or `instructor_defined` enrichment data.
 */
export async function buildTemplatePlanningBaseline(
  db: LoadedPlanningBaselineDb,
  input: BuildTemplatePlanningBaselineInput,
): Promise<TemplatePlanningBaseline> {
  const bundle = await loadTemplatePlanningBaselineBundle(db, input);
  return bundle.planningBaseline;
}

/**
 * Ticket 08 — Stage 1 Authorized Context Assembly & 4-Pass Role-Partitioned Retrieval (D3 / ADR-03).
 *
 * Pure DB + injected `aiEngineClient` service callable cleanly from `plan-worker-pipeline.ts`
 * under the least-privilege `ipa_worker` PostgreSQL role.
 *
 * Steps:
 * - Step A: Live Formateur ownership (`subjects.created_by`), `curriculum_versions.status = 'approved'`,
 *   `source_index_manifests` readiness (`status = 'indexed' AND active_generation > 0`),
 *   template & official baseline load.
 * - Step B: Live affected-session enrichment scoping + `compatibilityBindings` + `ENRICHMENT_NOT_INDEXED_YET`
 *   (skipped completely when `includeEnrichment === false`).
 * - Step C: Role-tailored French queries for active buckets only (`6 / 5 / 4 / 4`, ceiling 19,
 *   unused capacity never transferred), batched into ONE `embedTexts()` call, exact 5-tuple
 *   `EmbeddingIdentity` verification (marking manifest `reembed_required` on drift),
 *   independent SQL retrieval & ranking per bucket.
 * - Step D: Deterministic PDM baseline sufficiency check (`evaluatePdmStructuredBaselineSufficiency` +
 *   `evaluateStage1EvidenceSufficiency`), failing closed with `409 SOURCE_NOT_FOUND` when insufficient.
 */
export async function assemblePlanStage1Context(
  deps: PlanStage1ContextDeps,
  input: AssemblePlanStage1ContextInput,
): Promise<PlanStage1ContextSnapshot> {
  // ---- Step A: Live authorization, approved version, manifest readiness & official baseline ----
  const hierarchy = await loadTemplateHierarchy(deps.db, input.sessionTemplateId);
  if (
    !hierarchy ||
    hierarchy.subject.createdBy !== input.actorId ||
    hierarchy.template.subjectId !== input.subjectId ||
    hierarchy.template.curriculumVersionId !== input.curriculumVersionId
  ) {
    throw forbiddenError();
  }

  if (hierarchy.curriculumVersion.status !== "approved") {
    throw new AppError(
      409,
      "CURRICULUM_NOT_APPROVED",
      "La version de curriculum épinglée à cette séance n'est plus approuvée.",
    );
  }

  const manifest = await getManifestBySubjectId(deps.db, input.subjectId);
  const indexedIdentity = extractManifestEmbeddingIdentity(manifest);
  if (
    !manifest ||
    manifest.status !== "indexed" ||
    manifest.activeGeneration <= 0 ||
    indexedIdentity === null
  ) {
    throw new AppError(
      409,
      "SOURCE_INDEX_NOT_READY",
      "L'index des sources de cette matière n'est pas prêt. Lancez ou terminez la réindexation avant de générer un plan.",
    );
  }

  const bundle = await loadPlanningBaselineBundle(deps.db, hierarchy);
  const warnings: AiRunWarning[] = [];

  // ---- Step B: Affected-session enrichment scoping (strictly skipped when includeEnrichment = false) ----
  let scopedAmendmentIds: string[] = [];
  let compatibilityBindings: PlanEnrichmentCompatibilityBinding[] = [];

  if (input.includeEnrichment) {
    const candidateRows = await deps.db
      .select({
        amendmentId: instructorAmendments.id,
        title: instructorAmendments.title,
        pinnedCurriculumVersionId: instructorAmendments.pinnedCurriculumVersionId,
        affectedSessions: instructorAmendments.affectedSessions,
        compatibilityId: amendmentVersionCompatibilities.id,
      })
      .from(instructorAmendments)
      .leftJoin(
        amendmentVersionCompatibilities,
        and(
          eq(amendmentVersionCompatibilities.amendmentId, instructorAmendments.id),
          eq(amendmentVersionCompatibilities.curriculumVersionId, input.curriculumVersionId),
          eq(amendmentVersionCompatibilities.subjectId, input.subjectId),
          isNull(amendmentVersionCompatibilities.revokedAt),
        ),
      )
      .where(
        and(
          eq(instructorAmendments.subjectId, input.subjectId),
          eq(instructorAmendments.lifecycleStatus, "approved"),
          isNull(instructorAmendments.supersededById),
          or(
            eq(instructorAmendments.pinnedCurriculumVersionId, input.curriculumVersionId),
            eq(amendmentVersionCompatibilities.curriculumVersionId, input.curriculumVersionId),
          ),
        ),
      )
      .orderBy(asc(instructorAmendments.id), asc(amendmentVersionCompatibilities.id));

    const scopedIdsSet = new Set<string>();
    const scopedTitleById = new Map<string, string>();
    const compatBindingMap = new Map<string, PlanEnrichmentCompatibilityBinding>();

    for (const row of candidateRows) {
      const parsedRefs = affectedSessionRefSchema.array().safeParse(row.affectedSessions);
      if (!parsedRefs.success) {
        continue;
      }
      if (
        !matchesTemplateAffectedSessions(
          parsedRefs.data,
          hierarchy.template.id,
          bundle.structuralScopeKeys,
        )
      ) {
        continue;
      }

      if (row.pinnedCurriculumVersionId !== input.curriculumVersionId) {
        if (!row.compatibilityId) {
          continue;
        }
        const bindingKey = `${row.amendmentId}|${row.compatibilityId}`;
        if (!compatBindingMap.has(bindingKey)) {
          compatBindingMap.set(bindingKey, {
            amendmentId: row.amendmentId,
            compatibilityId: row.compatibilityId,
          });
        }
      }

      scopedIdsSet.add(row.amendmentId);
      scopedTitleById.set(row.amendmentId, row.title);
    }

    scopedAmendmentIds = Array.from(scopedIdsSet).sort();
    compatibilityBindings = Array.from(compatBindingMap.values()).sort((a, b) => {
      const amCmp = a.amendmentId.localeCompare(b.amendmentId);
      return amCmp !== 0 ? amCmp : a.compatibilityId.localeCompare(b.compatibilityId);
    });

    if (scopedAmendmentIds.length > 0) {
      const indexedRows = await deps.db
        .selectDistinct({ amendmentId: sourceChunks.amendmentId })
        .from(sourceChunks)
        .where(
          and(
            eq(sourceChunks.subjectId, input.subjectId),
            eq(sourceChunks.manifestId, manifest.id),
            eq(sourceChunks.indexGeneration, manifest.activeGeneration),
            eq(sourceChunks.isActive, true),
            eq(sourceChunks.origin, "instructor_defined"),
            eq(sourceChunks.sourceKind, "instructor_amendment"),
            inArray(sourceChunks.amendmentId, scopedAmendmentIds),
          ),
        );

      const indexedAmendmentIds = new Set(
        indexedRows
          .map((r) => r.amendmentId)
          .filter((id): id is string => typeof id === "string" && id.length > 0),
      );
      const unindexedTitles: string[] = [];
      for (const id of scopedAmendmentIds) {
        if (!indexedAmendmentIds.has(id)) {
          unindexedTitles.push(scopedTitleById.get(id) ?? id);
        }
      }

      if (unindexedTitles.length > 0) {
        warnings.push({
          code: "ENRICHMENT_NOT_INDEXED_YET",
          message:
            unindexedTitles.length === 1
              ? `L'enrichissement Formateur approuvé « ${unindexedTitles[0]} » n'est pas encore indexé dans la génération active ; lancez une réindexation pour l'inclure (aucun fragment synthétique injecté).`
              : `${unindexedTitles.length} enrichissements Formateur approuvés (${unindexedTitles.join(", ")}) ne sont pas encore indexés dans la génération active ; lancez une réindexation pour les inclure (aucun fragment synthétique injecté).`,
          requiresInstructorReview: true,
        });
      }
    }
  }

  // ---- Step C: Build active role-tailored queries, 1 batched embedTexts(), 5-tuple check, 4-pass retrieval ----
  const availableCategoriesSet = new Set<SourceCategory>(
    bundle.planningBaseline.availableOfficialCategories,
  );
  const retrievalBucketStatuses: RetrievalBucketStatuses = {
    pdm: availableCategoriesSet.has("pdm") ? "source_not_found" : "document_not_provided",
    guide_pedagogique: availableCategoriesSet.has("guide_pedagogique")
      ? "source_not_found"
      : "document_not_provided",
    guide_evaluation: availableCategoriesSet.has("guide_evaluation")
      ? "source_not_found"
      : "document_not_provided",
    instructor_enrichment: !input.includeEnrichment
      ? "excluded_by_request"
      : scopedAmendmentIds.length === 0
        ? "no_scoped_enrichment"
        : "source_not_found",
  };

  const activeBuckets: Array<{ bucket: ActiveBucketKey; query: string }> = [];
  for (const cat of OFFICIAL_CATEGORY_ORDER) {
    if (availableCategoriesSet.has(cat)) {
      activeBuckets.push({
        bucket: cat,
        query: buildRoleTailoredFrenchQuery(cat, bundle),
      });
    }
  }
  if (input.includeEnrichment && scopedAmendmentIds.length > 0) {
    activeBuckets.push({
      bucket: "instructor_enrichment",
      query: buildRoleTailoredFrenchQuery("instructor_enrichment", bundle),
    });
  }

  let activeIdentity: EmbeddingIdentity = indexedIdentity;
  const vectorByBucket = new Map<ActiveBucketKey, { query: string; vector: number[] }>();

  if (activeBuckets.length > 0) {
    const embedRes = await deps.aiEngineClient.embedTexts(
      activeBuckets.map((entry) => entry.query),
      {
        signal: input.signal,
        timeoutMs: input.embedTimeoutMs,
      },
    );

    if (embedRes.vectors.length !== activeBuckets.length) {
      throw new AppError(
        502,
        "AI_PROVIDER_UNAVAILABLE",
        "Le moteur IA a retourné un nombre incohérent de vecteurs d'embedding.",
      );
    }

    activeIdentity = {
      provider: embedRes.provider,
      model: embedRes.model,
      modelDigest: embedRes.model_digest,
      dimensions: embedRes.dimensions,
      isMock: embedRes.is_mock,
    };

    if (!embeddingIdentitiesEqual(indexedIdentity, activeIdentity)) {
      const diffs = describeEmbeddingMismatch(indexedIdentity, activeIdentity);
      await markManifestReembedRequired(
        deps.db,
        input.subjectId,
        `EMBEDDING_MODEL_MISMATCH: ${diffs.join(", ")}`,
      );
      throw new AppError(
        409,
        "EMBEDDING_MODEL_MISMATCH",
        "Le modèle d'embedding actif ne correspond plus à l'index courant. Une réindexation contrôlée est requise.",
        diffs.map((d) => ({ field: "embeddingIdentity", message: d })),
      );
    }

    activeBuckets.forEach((entry, idx) => {
      const vector = embedRes.vectors[idx];
      if (!vector) {
        throw new AppError(
          502,
          "AI_PROVIDER_UNAVAILABLE",
          "Un vecteur d'embedding attendu est manquant dans la réponse du moteur IA.",
        );
      }
      vectorByBucket.set(entry.bucket, { query: entry.query, vector });
    });
  }

  const retrievedChunks: FormateurRetrievedChunk[] = [];

  for (const cat of OFFICIAL_CATEGORY_ORDER) {
    const active = vectorByBucket.get(cat);
    if (!active) continue;
    const cap = STAGE1_RETRIEVAL_BUCKET_CAPS[cat];
    const candidates = await queryFormateurRetrievalCandidates(deps.db, {
      subjectId: input.subjectId,
      curriculumVersionId: input.curriculumVersionId,
      queryText: active.query,
      queryEmbedding: active.vector,
      embeddingIdentity: activeIdentity,
      claimGroundingMode: "official_only",
      includeEnrichment: false,
      documentCategories: [cat],
      candidateLimit: Math.max(cap * 4, 32),
    });
    const rankedResult = rankRetrievalCandidates(candidates, active.query, {
      ...input.rankingOptions,
      topK: cap,
    });
    retrievalBucketStatuses[cat] = rankedResult.evidenceStatus;
    for (const item of rankedResult.ranked) {
      retrievedChunks.push(toFormateurRetrievedChunk(item));
    }
  }

  const activeEnrichment = vectorByBucket.get("instructor_enrichment");
  if (activeEnrichment && input.includeEnrichment && scopedAmendmentIds.length > 0) {
    const cap = STAGE1_RETRIEVAL_BUCKET_CAPS.instructor_enrichment;
    const candidates = await queryFormateurEnrichmentCandidates(deps.db, {
      subjectId: input.subjectId,
      curriculumVersionId: input.curriculumVersionId,
      amendmentIds: scopedAmendmentIds,
      queryText: activeEnrichment.query,
      queryEmbedding: activeEnrichment.vector,
      embeddingIdentity: activeIdentity,
      candidateLimit: Math.max(cap * 4, 32),
    });
    const rankedResult = rankRetrievalCandidates(candidates, activeEnrichment.query, {
      ...input.rankingOptions,
      topK: cap,
    });
    retrievalBucketStatuses.instructor_enrichment = rankedResult.evidenceStatus;
    for (const item of rankedResult.ranked) {
      retrievedChunks.push(toFormateurRetrievedChunk(item));
    }
  }

  // ---- Step D: Deterministic PDM baseline sufficiency gate (ADR-03 §3.2) ----
  const pdmStructuredBaselineAvailable = evaluatePdmStructuredBaselineSufficiency({
    hasTraceableModuleAndSequenceProvenance: bundle.hasTraceableModuleAndSequenceProvenance,
    approvedObjectivesCount: bundle.planningBaseline.officialObjectives.length,
    approvedOfficialCompetenciesCount: bundle.planningBaseline.officialCompetencies.length,
    plannedMinutes: hierarchy.template.plannedMinutes,
  });

  const sufficiency = evaluateStage1EvidenceSufficiency({
    pdmBucketStatus: retrievalBucketStatuses.pdm,
    guidePedagogiqueBucketStatus: retrievalBucketStatuses.guide_pedagogique,
    guideEvaluationBucketStatus: retrievalBucketStatuses.guide_evaluation,
    pdmStructuredBaselineAvailable,
  });

  if (!sufficiency.ok) {
    const insufficiencyWarnings: AiRunWarning[] = [
      ...warnings,
      {
        code: "SOURCE_NOT_FOUND",
        message: sufficiency.message,
        requiresInstructorReview: true,
      },
    ];
    if (retrievalBucketStatuses.pdm === "document_not_provided") {
      insufficiencyWarnings.push({
        code: "PDM_SOURCE_NOT_PROVIDED",
        message:
          "Aucun document Programme d'études (pdm) n'est associé à cette version de curriculum.",
        requiresInstructorReview: true,
      });
    } else if (retrievalBucketStatuses.pdm === "source_not_found") {
      insufficiencyWarnings.push({
        code: "PDM_RETRIEVAL_NOT_FOUND",
        message:
          "Aucun fragment pertinent du Programme d'études (pdm) n'a été retrouvé pour cette séance.",
        requiresInstructorReview: true,
      });
    }
    throw new Stage1SourceNotFoundError(sufficiency.message, insufficiencyWarnings);
  }

  warnings.push(...sufficiency.warnings);

  const templateContext: PlanTemplateContextSnapshot = {
    id: hierarchy.template.id,
    code: hierarchy.template.code,
    title: hierarchy.template.title,
    description: hierarchy.template.description,
    plannedMinutes: hierarchy.template.plannedMinutes,
    deliveryType: hierarchy.template.deliveryType,
  };

  return {
    subjectId: input.subjectId,
    curriculumVersionId: input.curriculumVersionId,
    sessionTemplateId: input.sessionTemplateId,
    includeEnrichment: input.includeEnrichment,
    enrichmentAuthorization: {
      scopedAmendmentIds,
      compatibilityBindings,
    },
    templateContext,
    planningBaseline: bundle.planningBaseline,
    baselineRefs: bundle.baselineRefs,
    structuredBaselineEntries: bundle.structuredBaselineEntries,
    authoritativePdmPlannedMinutes: bundle.authoritativePdmPlannedMinutes,
    pdmStructuredBaselineAvailable,
    retrievalBucketStatuses,
    manifestId: manifest.id,
    manifestGeneration: manifest.activeGeneration,
    embeddingIdentity: activeIdentity,
    warnings,
    retrievedChunks,
  };
}
