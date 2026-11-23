import type {
  CurriculumVersionMetadata,
  ProvenanceReference,
  SourceDocument,
} from "@ipa/contracts";
import { formatProvenanceLabel } from "./curriculum-view-model";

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
