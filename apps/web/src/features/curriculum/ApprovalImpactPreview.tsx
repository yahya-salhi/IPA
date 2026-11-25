import { AlertTriangle, GitCompare } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { CurriculumVersionSummaryDto } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { compareCurriculumVersions, fetchSubjectAmendments } from "./curriculum-api";
import { curriculumKeys } from "./curriculum-keys";

interface ApprovalImpactPreviewProps {
  subjectId: string;
  previousApproved: CurriculumVersionSummaryDto;
  candidateVersionId: string;
  candidateVersionNumber: number;
}

export function ApprovalImpactPreview({
  subjectId,
  previousApproved,
  candidateVersionId,
  candidateVersionNumber,
}: ApprovalImpactPreviewProps) {
  const compareQuery = useQuery({
    queryKey: curriculumKeys.compare(subjectId, previousApproved.id, candidateVersionId),
    queryFn: () => compareCurriculumVersions(subjectId, previousApproved.id, candidateVersionId),
    enabled: previousApproved.id !== candidateVersionId,
  });

  const amendmentsQuery = useQuery({
    queryKey: curriculumKeys.amendments(subjectId, previousApproved.id),
    queryFn: () => fetchSubjectAmendments(subjectId, previousApproved.id),
  });

  const diff = compareQuery.data?.diff;
  const changedModules =
    diff?.modules.filter((m) => m.changeKind === "modified" || m.changeKind === "removed").length ??
    0;
  const changedSequences =
    diff?.sequences.filter((s) => s.changeKind === "modified" || s.changeKind === "removed")
      .length ?? 0;
  const changedSeances =
    diff?.seances.filter((s) => s.changeKind === "modified" || s.changeKind === "removed").length ??
    0;
  const activeAmendmentsToReconfirm =
    amendmentsQuery.data?.amendments.filter(
      (am) => am.isCurrentApproved && am.pinnedCurriculumVersionId !== candidateVersionId,
    ).length ?? 0;

  return (
    <section
      aria-label="Aperçu d'impact de la progression de version"
      className="rounded-md border border-status-yellow-border bg-status-yellow-light/70 p-4 text-xs text-status-yellow-fg space-y-2"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-semibold">
            Progression officielle : v{candidateVersionNumber} remplacera v
            {previousApproved.versionNumber}
          </p>
          <p className="leading-relaxed">
            La nouvelle version approuvée s'appliquera{" "}
            <strong>aux séances futures par défaut</strong>. La version v
            {previousApproved.versionNumber} deviendra <em>Remplacée</em> et restera intacte dans
            l'historique ; les éléments modifiés ou retirés ainsi que les amendements approuvés
            seront marqués pour révision.
          </p>
        </div>
      </div>

      {compareQuery.isPending || amendmentsQuery.isPending ? (
        <p className="pl-6 text-status-yellow-fg/90">Calcul de l'impact structurel serveur…</p>
      ) : compareQuery.error || amendmentsQuery.error ? (
        <p className="pl-6">
          {compareQuery.error instanceof ApiError
            ? compareQuery.error.message
            : "Aperçu détaillé indisponible (les contrôles serveur resteront appliqués à l'approbation)."}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-3 pl-6 pt-1 font-medium">
          <span className="inline-flex items-center gap-1 rounded border border-status-yellow-border bg-surface px-2 py-0.5 text-text-primary">
            <GitCompare className="h-3 w-3 text-primary-cobalt" aria-hidden="true" />
            <span>
              {changedModules} module(s) · {changedSequences} séquence(s) · {changedSeances}{" "}
              séance(s) modifiés/retirés
            </span>
          </span>
          <span className="inline-flex items-center rounded border border-status-yellow-border bg-surface px-2 py-0.5 text-text-primary">
            {activeAmendmentsToReconfirm} amendement(s) approuvé(s) à reconfirmer sur v
            {candidateVersionNumber}
          </span>
        </div>
      )}
    </section>
  );
}
