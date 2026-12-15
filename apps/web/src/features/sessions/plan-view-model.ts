import {
  LAYER_B_ACKNOWLEDGEABLE_WARNING_CODES,
  type CurriculumVersionStatus,
  type LayerBAcknowledgeableWarningCode,
  type PedagogicalPlanValidationReport,
  type PlanActivityPhase,
  type PlanAssessmentMethod,
  type PlanAuditEvent,
  type PlanCitationTargetSection,
  type PlanCreationMode,
  type PlanObjectiveClassification,
  type PlanResourceCategory,
  type PlanResourceRequirementLevel,
  type PlanRetrievalBucketStatus,
  type PlanValidationIssue,
  type PlannedActivity,
  type PostEditDriftFinding,
  type SessionDeliveryType,
  type SessionTemplateVersionStatus,
  type SessionTemplateVersionSummary,
  type SourceCategory,
  type SourceIndexStatus,
  type VerifiedBaselineCitationProjection,
} from "@ipa/contracts";

/**
 * Pure domain/presentation helpers for Ticket 08 Slice 5 (ADR-10 Decision 2 & S5-D3).
 * Zero React imports; 100% deterministically unit-testable offline.
 */

export const HOUSEKEEPING_OPEN_CANDIDATES_THRESHOLD = 5;

const ACKNOWLEDGEABLE_CODE_SET: ReadonlySet<string> = new Set(
  LAYER_B_ACKNOWLEDGEABLE_WARNING_CODES,
);

export type PlanVisualKind =
  | "approved"
  | "retired"
  | "manual_draft"
  | "ai_draft_unmodified"
  | "ai_draft_modified";

export type PlanVisualState = {
  kind: PlanVisualKind;
  isDashedAiDraft: boolean;
  aiTagText: "[Proposition IA — À valider]" | "[Proposition IA — Modifiée]" | null;
  containerClassName: string;
  screenReaderAnnouncement: string;
  isManualClone: boolean;
  cloneSourceVersionNumber: number | null;
};

export type PlanVisualStateInput = {
  status: SessionTemplateVersionStatus;
  creationMode: PlanCreationMode;
  hasFormateurEdits: boolean;
  parentVersionId: string | null;
  isCurrentApproved?: boolean;
};

/**
 * Enforces the exact 4-state AI-draft visual grammar & precedence (ADR-10 §2.3, 07-ui-rules.md §6):
 * 1. status === 'approved' -> solid settled border, zero dashed border, zero AI tag.
 * 2. status in {'rejected', 'archived'} -> muted read-only, never active AI proposal.
 * 3. creationMode === 'manual' (draft/in_review) -> solid border from birth, zero AI tag;
 *    when cloned (parentVersionId !== null), surfaces explicit lineage metadata.
 * 4. creationMode === 'ai_assisted' (draft/in_review) -> dashed Nebula Purple border + tag
 *    '[Proposition IA — À valider]' (hasFormateurEdits=false) or '[Proposition IA — Modifiée]' (true).
 */
export function resolvePlanVisualState(
  version: PlanVisualStateInput,
  cloneSourceVersionNumber: number | null = null,
): PlanVisualState {
  // Precedence 1: Approved (current or superseded)
  if (version.status === "approved") {
    return {
      kind: "approved",
      isDashedAiDraft: false,
      aiTagText: null,
      containerClassName: "rounded-lg border border-border bg-surface",
      screenReaderAnnouncement:
        version.isCurrentApproved === false
          ? "Plan pédagogique approuvé (remplacé par une version ultérieure)."
          : "Plan pédagogique approuvé par le Formateur.",
      isManualClone: false,
      cloneSourceVersionNumber: null,
    };
  }

  // Precedence 2: Retired (rejected or archived)
  if (version.status === "rejected" || version.status === "archived") {
    return {
      kind: "retired",
      isDashedAiDraft: false,
      aiTagText: null,
      containerClassName: "rounded-lg border border-border bg-surface-secondary/40",
      screenReaderAnnouncement:
        version.status === "rejected"
          ? "Version de plan rejetée (lecture seule)."
          : "Version de plan archivée (lecture seule).",
      isManualClone: false,
      cloneSourceVersionNumber: null,
    };
  }

  // Precedence 3: Manual draft / in_review
  if (version.creationMode === "manual") {
    const isManualClone = version.parentVersionId !== null;
    return {
      kind: "manual_draft",
      isDashedAiDraft: false,
      aiTagText: null,
      containerClassName: "rounded-lg border border-border bg-surface",
      screenReaderAnnouncement: isManualClone
        ? "Brouillon manuel issu d'une copie (non approuvé)."
        : "Brouillon rédigé manuellement par le Formateur (non approuvé).",
      isManualClone,
      cloneSourceVersionNumber: isManualClone ? cloneSourceVersionNumber : null,
    };
  }

  // Precedence 4a/4b: AI-assisted draft / in_review
  if (version.hasFormateurEdits) {
    return {
      kind: "ai_draft_modified",
      isDashedAiDraft: true,
      aiTagText: "[Proposition IA — Modifiée]",
      containerClassName:
        "rounded-lg border border-dashed border-synthesis-purple-border bg-synthesis-purple-light/40",
      screenReaderAnnouncement:
        "Proposition assistée par IA, modifiée par le Formateur, en attente de validation.",
      isManualClone: false,
      cloneSourceVersionNumber: null,
    };
  }

  return {
    kind: "ai_draft_unmodified",
    isDashedAiDraft: true,
    aiTagText: "[Proposition IA — À valider]",
    containerClassName:
      "rounded-lg border border-dashed border-synthesis-purple-border bg-synthesis-purple-light/40",
    screenReaderAnnouncement: "Proposition assistée par IA, non approuvée, à valider par le Formateur.",
    isManualClone: false,
    cloneSourceVersionNumber: null,
  };
}

export type PartitionedPlanVersions = {
  currentApproved: SessionTemplateVersionSummary | null;
  openCandidates: SessionTemplateVersionSummary[];
  historical: SessionTemplateVersionSummary[];
  showHousekeepingHint: boolean;
};

function byVersionDesc(a: SessionTemplateVersionSummary, b: SessionTemplateVersionSummary): number {
  return b.versionNumber - a.versionNumber;
}

/**
 * Partitions and orders template versions per ADR-10 §2.9:
 * 1. Current approved pinned first (if present).
 * 2. Open in_review / draft ordered versionNumber DESC.
 * 3. Historical (superseded approved, rejected, archived) ordered versionNumber DESC.
 * Surfaces non-blocking housekeeping hint when >= 5 open candidates accumulate (ADR-08 §3.3).
 */
export function partitionPlanVersions(
  versions: readonly SessionTemplateVersionSummary[],
): PartitionedPlanVersions {
  let currentApproved: SessionTemplateVersionSummary | null = null;
  const openCandidates: SessionTemplateVersionSummary[] = [];
  const historical: SessionTemplateVersionSummary[] = [];

  for (const version of versions) {
    const isActiveApproved =
      version.isCurrentApproved ||
      (version.status === "approved" && version.supersededById === null);

    if (isActiveApproved && currentApproved === null) {
      currentApproved = version;
    } else if (version.status === "draft" || version.status === "in_review") {
      openCandidates.push(version);
    } else {
      historical.push(version);
    }
  }

  openCandidates.sort(byVersionDesc);
  historical.sort(byVersionDesc);

  return {
    currentApproved,
    openCandidates,
    historical,
    showHousekeepingHint: openCandidates.length >= HOUSEKEEPING_OPEN_CANDIDATES_THRESHOLD,
  };
}

/**
 * Resolves the active Studio versionId from the URL `?versionId=` query parameter (S5-D3).
 * Invalid, unknown, or inaccessible values are ignored in favor of deterministic fallback:
 * current approved -> latest open (in_review / draft) -> latest version -> null.
 */
export function resolveSelectedVersionId(
  versions: readonly SessionTemplateVersionSummary[],
  requestedVersionId: string | null | undefined,
): string | null {
  if (versions.length === 0) {
    return null;
  }

  const trimmed = requestedVersionId?.trim() ?? "";
  if (trimmed.length > 0 && versions.some((v) => v.id === trimmed)) {
    return trimmed;
  }

  const partitioned = partitionPlanVersions(versions);
  if (partitioned.currentApproved) {
    return partitioned.currentApproved.id;
  }
  if (partitioned.openCandidates.length > 0) {
    return partitioned.openCandidates[0]!.id;
  }

  const sortedAll = [...versions].sort(byVersionDesc);
  return sortedAll[0]?.id ?? null;
}

export type RequiredWarningGroup = {
  code: LayerBAcknowledgeableWarningCode;
  label: string;
  findings: ReadonlyArray<PlanValidationIssue | PostEditDriftFinding>;
};

export const LAYER_B_WARNING_CODE_LABELS: Record<LayerBAcknowledgeableWarningCode, string> = {
  MISSING_EVALUATION_CRITERIA_MAPPING: "Critères d'évaluation officiels non associés",
  RESOURCE_FEASIBILITY_UNVERIFIED: "Faisabilité matérielle et ressources non vérifiées",
  PRACTICAL_RESOURCES_MISSING: "Ressources pratiques manquantes pour une séance pratique/mixte",
  SAFETY_INSTRUCTIONS_MISSING: "Consignes de sécurité absentes pour une séance pratique/mixte",
  OFFICIAL_DURATION_DEVIATION: "Écart avec la durée de référence officielle de la séance",
  PDM_SOURCE_NOT_PROVIDED: "Programme d'études non fourni lors de la vérification",
  GUIDE_EVALUATION_NOT_AVAILABLE: "Guide d'Évaluation indisponible dans les sources approuvées",
  GUIDE_PEDAGOGIQUE_NOT_AVAILABLE: "Guide Pédagogique indisponible dans les sources approuvées",
  OBJECTIVE_CLASSIFICATION_DOWNGRADED:
    "Classification d'un objectif déclassée vers « Défini par le Formateur »",
  POST_EDIT_CITATION_DRIFT: "Dérive de citation détectée suite aux modifications du brouillon",
};

function isAcknowledgeableLayerBCode(code: string): code is LayerBAcknowledgeableWarningCode {
  return ACKNOWLEDGEABLE_CODE_SET.has(code);
}

/**
 * Derives required Tier 3 acknowledgement groups strictly from live Layer B
 * `validationReport` findings (`warnings[]` + `postEditDrift[]`) where
 * `requiresInstructorReview === true` and `code` belongs to the closed Layer B allowlist.
 * Layer A codes (such as `NO_MODEL_CITATIONS_PROVIDED`) are never included.
 */
export function groupRequiredWarningAcknowledgements(
  report: PedagogicalPlanValidationReport,
): RequiredWarningGroup[] {
  const grouped = new Map<
    LayerBAcknowledgeableWarningCode,
    Array<PlanValidationIssue | PostEditDriftFinding>
  >();

  const candidates: ReadonlyArray<PlanValidationIssue | PostEditDriftFinding> = [
    ...report.warnings,
    ...report.postEditDrift,
  ];

  for (const finding of candidates) {
    if (!finding.requiresInstructorReview) {
      continue;
    }
    if (!isAcknowledgeableLayerBCode(finding.code)) {
      continue;
    }
    const bucket = grouped.get(finding.code);
    if (bucket) {
      bucket.push(finding);
    } else {
      grouped.set(finding.code, [finding]);
    }
  }

  return Array.from(grouped.entries())
    .sort(([codeA], [codeB]) => codeA.localeCompare(codeB))
    .map(([code, findings]) => ({
      code,
      label: LAYER_B_WARNING_CODE_LABELS[code],
      findings,
    }));
}

export const DELIVERY_TYPE_LABELS: Record<SessionDeliveryType, string> = {
  theoretical: "Théorique",
  practical: "Pratique (TP)",
  mixed: "Mixte (Cours + TP)",
};

export const VERSION_STATUS_LABELS: Record<SessionTemplateVersionStatus, string> = {
  draft: "Brouillon",
  in_review: "En révision",
  approved: "Approuvé",
  rejected: "Rejeté",
  archived: "Archivé",
};

export const CREATION_MODE_LABELS: Record<PlanCreationMode, string> = {
  ai_assisted: "Assisté par IA",
  manual: "Rédaction manuelle",
};

export const OBJECTIVE_CLASSIFICATION_LABELS: Record<PlanObjectiveClassification, string> = {
  official_requirement: "Exigence officielle",
  officially_derived: "Dérivé du Programme d'études",
  instructor_defined: "Défini par le Formateur",
};

export const ACTIVITY_PHASE_LABELS: Record<PlanActivityPhase, string> = {
  introduction: "Introduction",
  presentation: "Exposé / Apport",
  demonstration: "Démonstration",
  guided_practice: "Pratique guidée",
  independent_practice: "Pratique autonome",
  assessment: "Évaluation formative",
  synthesis: "Synthèse",
  transition: "Transition",
};

export const RESOURCE_CATEGORY_LABELS: Record<PlanResourceCategory, string> = {
  equipment: "Équipement",
  software: "Logiciel",
  material: "Consommable / Matériel",
  documentation: "Documentation",
  other: "Autre",
};

export const RESOURCE_REQUIREMENT_LABELS: Record<PlanResourceRequirementLevel, string> = {
  mandatory: "Obligatoire",
  optional: "Optionnel",
  alternative: "Alternative",
};

export const ASSESSMENT_METHOD_LABELS: Record<PlanAssessmentMethod, string> = {
  diagnostic_questioning: "Questionnement diagnostique",
  formative_check: "Vérification formative",
  practical_observation: "Observation pratique",
  tp_checklist: "Grille de contrôle TP",
  written_exercise: "Exercice écrit",
  oral_questioning: "Questionnement oral",
  none: "Aucune",
};

export const SOURCE_CATEGORY_LABELS: Record<SourceCategory, string> = {
  pdm: "Programme d'études",
  guide_pedagogique: "Guide Pédagogique",
  guide_evaluation: "Guide d'Évaluation",
};

export const RETRIEVAL_BUCKET_STATUS_LABELS: Record<PlanRetrievalBucketStatus, string> = {
  sufficient: "Sources disponibles",
  source_not_found: "Aucun fragment pertinent trouvé",
  document_not_provided: "Document non fourni",
  no_scoped_enrichment: "Aucun enrichissement compatible",
  excluded_by_request: "Exclu par le Formateur",
};

export const PLAN_AUDIT_ACTION_LABELS: Record<PlanAuditEvent["action"], string> = {
  plan_version_created: "Version de plan créée",
  plan_draft_edited: "Brouillon modifié",
  plan_submitted_for_review: "Soumis en révision",
  plan_revalidated: "Rapport de validation réévalué",
  plan_approved: "Plan approuvé",
  plan_approval_rejected: "Approbation refusée (garde serveur)",
  plan_rejected: "Version rejetée",
  plan_archived: "Version archivée",
};

export const CURRICULUM_VERSION_STATUS_LABELS: Record<CurriculumVersionStatus, string> = {
  draft: "Brouillon",
  approved: "Approuvée",
  superseded: "Remplacée",
};

export const SOURCE_INDEX_STATUS_LABELS: Record<SourceIndexStatus, string> = {
  pending: "En attente d'indexation",
  indexing: "Indexation en cours",
  indexed: "Indexé",
  failed: "Échec d'indexation",
  reembed_required: "Réindexation requise",
};

export const CITATION_TARGET_SECTION_LABELS: Record<PlanCitationTargetSection, string> = {
  objectives: "Objectifs",
  competencies: "Compétences",
  methods: "Méthodes",
  activities: "Activités",
  resources: "Ressources",
  safety: "Sécurité",
  assessment: "Évaluation",
  general: "Général",
};

export const BASELINE_KIND_LABELS: Record<
  VerifiedBaselineCitationProjection["baselineKind"],
  string
> = {
  module: "Module",
  sequence: "Séquence",
  seance: "Séance",
  objective: "Objectif",
  competency: "Compétence",
  criterion: "Critère",
};

export function getVersionStatusBadgeMeta(version: {
  status: SessionTemplateVersionStatus;
  supersededById: string | null;
  isCurrentApproved?: boolean;
}): { label: string; className: string } {
  if (version.status === "approved") {
    const isSuperseded =
      version.supersededById !== null || version.isCurrentApproved === false;
    return isSuperseded
      ? {
          label: "Approuvé (remplacé)",
          className: "border-border bg-surface-secondary text-text-muted",
        }
      : {
          label: "Approuvé (actif)",
          className: "border-primary-cobalt-border bg-primary-cobalt-light text-primary-cobalt",
        };
  }
  if (version.status === "in_review") {
    return {
      label: "En révision",
      className: "border-status-yellow-border bg-status-yellow-light text-status-yellow-fg",
    };
  }
  if (version.status === "rejected") {
    return {
      label: "Rejeté",
      className: "border-status-red-border bg-status-red-light text-status-red-fg",
    };
  }
  if (version.status === "archived") {
    return {
      label: "Archivé",
      className: "border-border bg-surface-secondary text-text-muted",
    };
  }
  return {
    label: "Brouillon",
    className: "border-border bg-surface-secondary text-text-secondary",
  };
}

export function computeTotalActivityMinutes(
  activities: ReadonlyArray<Pick<PlannedActivity, "durationMinutes">>,
): number {
  let total = 0;
  for (const activity of activities) {
    if (Number.isFinite(activity.durationMinutes)) {
      total += activity.durationMinutes;
    }
  }
  return total;
}

export function formatDurationMinutes(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 0) {
    return "0 min";
  }
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60);
  const rem = rounded % 60;
  if (hours === 0) {
    return `${rem} min`;
  }
  if (rem === 0) {
    return `${hours} h`;
  }
  return `${hours} h ${String(rem).padStart(2, "0")}`;
}

export function formatFrenchDateTime(iso: string | null | undefined): string {
  if (!iso) {
    return "—";
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(parsed);
}
