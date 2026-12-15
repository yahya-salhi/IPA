import type {
  AppliedCorrection,
  CurriculumVersionMetadata,
  ModuleReconciliationStatus,
  ProvenanceReference,
  SourceCategory,
  SourceDocument,
} from "@ipa/contracts";
import {
  formatFrenchDateTime,
  formatProvenanceLabel,
  RECONCILIATION_STATUS_LABELS,
  SOURCE_CATEGORY_META,
} from "./curriculum-view-model";

export function ProvenanceBadges({
  references,
  sourcesById,
}: {
  references: readonly ProvenanceReference[];
  sourcesById: ReadonlyMap<string, SourceDocument>;
}) {
  if (references.length === 0) {
    return (
      <span className="inline-flex items-center rounded-sm border border-status-red-border bg-status-red-light px-2 py-0.5 font-mono text-xs text-status-red-fg">
        [Source manquante]
      </span>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {references.map((ref) => (
        <span
          key={`${ref.documentVersionId}:${ref.location}`}
          className="inline-flex items-center rounded-sm border border-border bg-surface-secondary px-2 py-0.5 font-mono text-xs text-text-secondary"
        >
          [{formatProvenanceLabel(ref, sourcesById)}]
        </span>
      ))}
    </span>
  );
}

export function OriginBadge({ origin }: { origin: "official" | "instructor_defined" }) {
  if (origin === "instructor_defined") {
    return (
      <span className="inline-flex items-center rounded-full border border-status-yellow-border bg-status-yellow-light px-2.5 py-0.5 text-xs font-medium text-status-yellow-fg">
        Définie par le Formateur (non officielle)
      </span>
    );
  }

  return (
    <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
      Officielle
    </span>
  );
}

export function AiProposalTag({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center rounded-sm border border-synthesis-purple-border bg-synthesis-purple-light px-2 py-0.5 font-mono text-xs text-synthesis-purple-dark">
      {label}
    </span>
  );
}

export function ReconciliationStatusBadge({ status }: { status: ModuleReconciliationStatus }) {
  const label = RECONCILIATION_STATUS_LABELS[status];
  if (status === "confirmed") {
    return (
      <span className="inline-flex items-center rounded-full border border-primary-cobalt-border bg-primary-cobalt-light px-2 py-0.5 text-[11px] font-medium text-primary-cobalt">
        {label}
      </span>
    );
  }
  if (status === "missing_source") {
    return (
      <span className="inline-flex items-center rounded-full border border-status-yellow-border bg-status-yellow-light px-2 py-0.5 text-[11px] font-medium text-status-yellow-fg">
        {label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-status-red-border bg-status-red-light px-2 py-0.5 text-[11px] font-medium text-status-red-fg">
      {label}
    </span>
  );
}

export function SourceCoveragePills({ coverage }: { coverage: readonly SourceCategory[] }) {
  const covered = new Set(coverage);
  return (
    <span
      role="group"
      className="inline-flex flex-wrap items-center gap-1"
      aria-label="Couverture des sources officielles"
    >
      {SOURCE_CATEGORY_META.map((meta) => {
        const present = covered.has(meta.category);
        const accessibleLabel = `${meta.label} : ${present ? "présent" : "absent"}`;
        return (
          <span
            key={meta.category}
            title={accessibleLabel}
            className={`inline-flex items-center rounded-sm border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
              present
                ? "border-primary-cobalt-border bg-primary-cobalt-light text-primary-cobalt"
                : "border-border-light bg-surface-secondary text-text-muted opacity-65"
            }`}
          >
            <span aria-hidden="true">{meta.compactCode}</span>
            <span className="sr-only">{accessibleLabel}</span>
          </span>
        );
      })}
    </span>
  );
}

export function FormateurCorrectedBadge({ correction }: { correction: AppliedCorrection }) {
  return (
    <span
      title={`Correction documentée le ${formatFrenchDateTime(correction.decidedAt)}`}
      className="inline-flex items-center rounded-sm border border-synthesis-purple-border bg-synthesis-purple-light px-2 py-0.5 text-[11px] font-medium text-synthesis-purple-dark"
    >
      Corrigé par le Formateur
    </span>
  );
}

export function VersionStatusBadge({ version }: { version: CurriculumVersionMetadata }) {
  if (version.status === "approved") {
    return (
      <span className="inline-flex items-center rounded-full border border-primary-cobalt-border bg-primary-cobalt-light px-2.5 py-0.5 text-xs font-medium text-primary-cobalt">
        Approuvée · v{version.versionNumber}
      </span>
    );
  }

  if (version.status === "superseded") {
    return (
      <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-muted">
        Remplacée · v{version.versionNumber}
      </span>
    );
  }

  if (version.staleRevision) {
    return (
      <span className="inline-flex items-center rounded-full border border-status-yellow-border bg-status-yellow-light px-2.5 py-0.5 text-xs font-medium text-status-yellow-fg">
        Brouillon obsolète · v{version.versionNumber}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
      Brouillon · v{version.versionNumber}
    </span>
  );
}
