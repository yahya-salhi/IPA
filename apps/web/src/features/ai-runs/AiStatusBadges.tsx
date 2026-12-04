import type {
  AiDisableReason,
  AiProviderHealthStatus,
  AiRunStatus,
  CitationRejectionReason,
} from "@ipa/contracts";

const RUN_STATUS_META: Record<AiRunStatus, { label: string; className: string }> = {
  queued: {
    label: "En file",
    className: "border-primary-cobalt-border bg-primary-cobalt-light text-primary-cobalt",
  },
  running: {
    label: "En cours",
    className: "border-primary-cobalt-border bg-primary-cobalt-light text-primary-cobalt",
  },
  succeeded: {
    label: "Réussie",
    className: "border-border bg-surface-secondary text-text-primary",
  },
  needs_review: {
    label: "À réviser",
    className: "border-status-yellow-border bg-status-yellow-light text-status-yellow-fg",
  },
  failed: {
    label: "Échec",
    className: "border-status-red-border bg-status-red-light text-status-red-fg",
  },
};

export const DISABLE_REASON_LABELS: Record<AiDisableReason, string> = {
  env_api_disabled: "Verrou serveur API désactivé (AI_ENABLED=false)",
  env_engine_disabled: "Verrou serveur Moteur IA désactivé (AI_ENGINE_ENABLED=false)",
  runtime_disabled: "Interrupteur Formateur désactivé en base de données",
  engine_unreachable: "Moteur IA local inaccessible",
};

export const CITATION_REASON_LABELS: Record<CitationRejectionReason, string> = {
  SOURCE_NOT_FOUND: "Source introuvable en base",
  OUT_OF_SUBJECT_SCOPE: "Source appartenant à une autre matière",
  OUT_OF_AUTHORIZED_VERSION_SCOPE: "Version non incluse dans le périmètre autorisé",
  INVALID_PAGE_NUMBER: "Numéro de page invalide",
  PAGE_OUT_OF_BOUNDS: "Page hors limites du document vérifié",
  PDF_PAGE_SEMANTICS_ON_NON_PDF: "Numéro de page PDF appliqué à un fichier DOCX/XLSX",
  INVALID_LOCATION_REFERENCE: "Référence documentaire non vérifiable",
  CHUNK_NOT_IN_RETRIEVED_SET: "Fragment absent de l'ensemble récupéré",
  CHUNK_PROVENANCE_MISMATCH: "Provenance du fragment incohérente",
  OFFICIAL_CLAIM_REQUIRES_OFFICIAL_ORIGIN:
    "Une exigence officielle exige une source d'origine officielle",
  INSUFFICIENT_EVIDENCE_SOURCE_NOT_FOUND: "Preuve insuffisante (source introuvable)",
  BASELINE_REF_NOT_FOUND: "Référence de base officielle introuvable",
  DOCUMENT_CATEGORY_ROLE_MISMATCH:
    "Catégorie documentaire incompatible avec le type d'affirmation",
};

export function AiRunStatusBadge({ status }: { status: AiRunStatus }) {
  const meta = RUN_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

export function KillSwitchBadge({ effectiveEnabled }: { effectiveEnabled: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
        effectiveEnabled
          ? "border-primary-cobalt-border bg-primary-cobalt-light text-primary-cobalt"
          : "border-status-red-border bg-status-red-light text-status-red-fg"
      }`}
    >
      {effectiveEnabled ? "IA activée" : "IA désactivée"}
    </span>
  );
}

export function ProviderHealthBadge({ status }: { status: AiProviderHealthStatus }) {
  const styles: Record<AiProviderHealthStatus, { label: string; className: string }> = {
    healthy: {
      label: "Fournisseur opérationnel",
      className: "border-border bg-surface-secondary text-text-primary",
    },
    unhealthy: {
      label: "Fournisseur indisponible",
      className: "border-status-red-border bg-status-red-light text-status-red-fg",
    },
    unreachable: {
      label: "Moteur injoignable",
      className: "border-status-red-border bg-status-red-light text-status-red-fg",
    },
    disabled: {
      label: "Fournisseur arrêté",
      className: "border-border bg-surface-secondary text-text-muted",
    },
  };
  const meta = styles[status];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

export function MockProvenanceBadge() {
  return (
    <span className="inline-flex items-center rounded-sm border border-status-yellow-border bg-status-yellow-light px-2 py-0.5 font-mono text-[11px] font-medium text-status-yellow-fg">
      [Simulation Mock — non issu d&apos;un modèle réel]
    </span>
  );
}
