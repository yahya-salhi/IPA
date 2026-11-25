import { Clock, ExternalLink } from "lucide-react";
import { Link } from "react-router-dom";
import type { CurriculumVersionSummaryDto } from "@ipa/contracts";
import { formatFrenchDateTime } from "./curriculum-view-model";
import { VersionStatusBadge } from "./ProvenanceBadge";
import { ReReviewFlagsPanel } from "./ReReviewFlagsPanel";
import { VersionDiffView } from "./VersionDiffView";

interface VersionHistoryCompareWorkspaceProps {
  subjectId: string;
  versions: readonly CurriculumVersionSummaryDto[];
  activeVersionId: string;
  onNavigateToAmendment: (amendmentId: string) => void;
}

export function VersionHistoryCompareWorkspace({
  subjectId,
  versions,
  activeVersionId,
  onNavigateToAmendment,
}: VersionHistoryCompareWorkspaceProps) {
  const sortedNewestFirst = [...versions].sort((a, b) => b.versionNumber - a.versionNumber);

  return (
    <div className="space-y-6">
      {/* Official Version Timeline */}
      <section
        aria-label="Chronologie des versions officielles du curriculum"
        className="rounded-lg border border-border bg-surface p-5 shadow-xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
            <h2 className="text-lg font-semibold tracking-tight text-text-primary">
              Chronologie des versions officielles ({sortedNewestFirst.length})
            </h2>
          </div>
          <p className="text-xs text-text-muted">
            Toute nouvelle approbation s'applique aux séances futures par défaut ; les versions
            remplacées restent consultables en lecture seule.
          </p>
        </div>

        {sortedNewestFirst.length === 0 ? (
          <p className="text-sm text-text-secondary">
            Aucune version de curriculum n'a encore été extraite pour cette matière.
          </p>
        ) : (
          <ol className="space-y-2.5">
            {sortedNewestFirst.map((version) => {
              const isCurrent = version.id === activeVersionId;
              return (
                <li
                  key={version.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-md border p-3.5 text-xs ${
                    isCurrent
                      ? "border-primary-cobalt-border bg-primary-cobalt-light/30"
                      : "border-border bg-surface"
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-text-primary">
                        Version v{version.versionNumber}
                      </span>
                      <VersionStatusBadge version={version} />
                      {isCurrent ? (
                        <span className="rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] font-medium text-text-secondary">
                          Sélectionnée
                        </span>
                      ) : null}
                    </div>
                    <p className="text-text-muted">
                      {version.approvedAt
                        ? `Approuvée le ${formatFrenchDateTime(version.approvedAt)}`
                        : version.staleRevision
                          ? "Brouillon obsolète — une réextraction est requise."
                          : "Brouillon en cours de révision."}
                    </p>
                  </div>

                  <Link
                    to={`/formateur/curriculum/${version.id}`}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                  >
                    <span>Ouvrir v{version.versionNumber}</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </Link>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {/* Persisted Re-Review Flags */}
      <ReReviewFlagsPanel subjectId={subjectId} onNavigateToAmendment={onNavigateToAmendment} />

      {/* Read-only Side-by-Side Comparison */}
      <VersionDiffView subjectId={subjectId} versions={versions} />
    </div>
  );
}
