import { useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, CheckCircle2, Lock, ShieldCheck, XCircle } from "lucide-react";
import type {
  CurriculumVersionSummaryDto,
  ExtractionResponse,
  SourceDocument,
} from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { ApprovalImpactPreview } from "./ApprovalImpactPreview";
import {
  canApproveVersion,
  formatFrenchDateTime,
  partitionCurriculumIssues,
  summarizeHoursState,
} from "./curriculum-view-model";
import { HoursReconciliationCard } from "./HoursReconciliationCard";
import { VersionStatusBadge } from "./ProvenanceBadge";

interface ApprovalStepProps {
  subjectId?: string;
  previousApproved?: CurriculumVersionSummaryDto | null;
  subjectPlannedHours: number;
  sources: readonly SourceDocument[];
  extraction: ExtractionResponse;
  isApproving: boolean;
  approveError: unknown;
  onBackToReview: () => void;
  onBackToExtract: () => void;
  onApprove: (note?: string) => Promise<void>;
}

export function ApprovalStep({
  subjectId,
  previousApproved = null,
  subjectPlannedHours,
  sources,
  extraction,
  isApproving,
  approveError,
  onBackToReview,
  onBackToExtract,
  onApprove,
}: ApprovalStepProps) {
  const [note, setNote] = useState("");
  const { proposal, issues, version } = extraction;

  const sourcesById = useMemo(
    () => new Map(sources.map((doc) => [doc.id, doc] as const)),
    [sources],
  );
  const partitioned = useMemo(() => partitionCurriculumIssues(issues), [issues]);
  const hoursSummary = useMemo(
    () => summarizeHoursState(proposal, issues, subjectPlannedHours),
    [proposal, issues, subjectPlannedHours],
  );

  const isStale = Boolean(version?.staleRevision);
  const isApproved = version?.status === "approved";
  const isSuperseded = version?.status === "superseded";
  const approvable = canApproveVersion(version, issues);

  const serverError =
    approveError instanceof ApiError
      ? { message: approveError.message, details: approveError.details }
      : approveError
        ? { message: "L'approbation a échoué. Vérifiez les prérequis puis réessayez.", details: [] }
        : null;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <section
        aria-label="Étape 4 : Approbation officielle"
        className="rounded-lg border border-border bg-surface p-6 shadow-xs lg:col-span-8 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-text-primary">
              4. Validation finale et approbation du curriculum officiel
            </h2>
            <p className="mt-1 text-sm text-text-secondary">
              L'approbation fige cette révision en base officielle immuable. Aucun contournement
              n'existe lorsqu'un blocage subsiste ou que les sources ont été modifiées.
            </p>
          </div>
          {version ? <VersionStatusBadge version={version} /> : null}
        </div>

        {isApproved && version ? (
          <div
            role="status"
            className="rounded-lg border border-border bg-surface-secondary/40 p-5 space-y-2"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
              <CheckCircle2 className="h-5 w-5 text-primary-cobalt" aria-hidden="true" />
              <span>Version v{version.versionNumber} officiellement approuvée</span>
            </div>
            <p className="text-xs text-text-secondary">
              {version.approvedAt
                ? `Enregistrée le ${formatFrenchDateTime(version.approvedAt)}. `
                : ""}
              Cette version officielle est immuable. Toute évolution ultérieure des sources créera
              une nouvelle version de révision.
            </p>
          </div>
        ) : null}

        {isSuperseded && version ? (
          <div className="flex items-center gap-2 rounded-md border border-border bg-surface-secondary p-4 text-sm text-text-secondary">
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              La version v{version.versionNumber} est remplacée et ne peut plus être approuvée.
            </span>
          </div>
        ) : null}

        {isStale ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-status-yellow-border bg-status-yellow-light p-4 text-sm text-status-yellow-fg"
          >
            <span>
              Cette version est obsolète et ne peut pas être approuvée. Relancez l'extraction pour
              créer une nouvelle version.
            </span>
            <button
              type="button"
              onClick={onBackToExtract}
              className="h-8 rounded-md border border-status-yellow-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary"
            >
              Relancer l'extraction
            </button>
          </div>
        ) : null}

        {!isApproved && !isSuperseded && !isStale && previousApproved && subjectId && version ? (
          <ApprovalImpactPreview
            subjectId={subjectId}
            previousApproved={previousApproved}
            candidateVersionId={extraction.versionId}
            candidateVersionNumber={version.versionNumber}
          />
        ) : null}

        {/* Contrôles pré-approbation */}
        <section aria-label="Contrôles pré-approbation" className="space-y-3">
          <h3 className="text-sm font-semibold text-text-primary">Vérifications d'approbation</h3>

          {partitioned.openBlockers.length > 0 ? (
            <div
              role="alert"
              className="rounded-md border border-status-red-border bg-status-red-light p-4 text-xs text-status-red-fg space-y-2"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{partitioned.openBlockers.length} blocage(s) empêchent l'approbation :</span>
              </div>
              <ul className="list-disc space-y-1 pl-5">
                {partitioned.openBlockers.map((blocker) => (
                  <li key={blocker.id ?? `${blocker.code}:${blocker.fieldPath}`}>
                    <span className="font-mono">{blocker.fieldPath}</span> ({blocker.code}) :{" "}
                    {blocker.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-md border border-border bg-surface-secondary/50 p-3 text-xs text-text-primary">
              <CheckCircle2 className="h-4 w-4 text-primary-cobalt shrink-0" aria-hidden="true" />
              <span>Aucun blocage ouvert : les règles déterministes et conflits sont validés.</span>
            </div>
          )}

          {partitioned.warnings.length > 0 ? (
            <div
              role="status"
              className="rounded-md border border-status-yellow-border bg-status-yellow-light p-4 text-xs text-status-yellow-fg space-y-2"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {partitioned.warnings.length} avertissement(s) non bloquant(s) (visibles, sans
                  empêcher l'approbation) :
                </span>
              </div>
              <ul className="list-disc space-y-1 pl-5">
                {partitioned.warnings.map((warning) => (
                  <li key={warning.id ?? `${warning.code}:${warning.fieldPath}`}>
                    <span className="font-mono">{warning.fieldPath}</span> ({warning.code}) :{" "}
                    {warning.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {hoursSummary.officialTotal.kind === "absent" ? (
            <p className="rounded-md border border-border bg-surface-secondary/40 p-3 text-xs text-text-secondary">
              Aucun total officiel trouvé dans les documents : cette absence ne bloque pas
              l'approbation et la durée prévue Formateur ({subjectPlannedHours} h) n'est pas copiée
              comme total officiel.
            </p>
          ) : null}
        </section>

        {serverError ? (
          <div
            role="alert"
            className="rounded-md border border-status-red-border bg-status-red-light p-3 text-xs text-status-red-fg space-y-1"
          >
            <p className="font-semibold">{serverError.message}</p>
            {serverError.details.length > 0 ? (
              <ul className="list-disc pl-5">
                {serverError.details.map((detail) => (
                  <li key={`${detail.field}:${detail.message}`}>
                    <span className="font-mono">{detail.field}</span> : {detail.message}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {!isApproved && !isSuperseded ? (
          <div className="space-y-2">
            <label htmlFor="approval-note" className="block text-xs font-medium text-text-primary">
              Note d'approbation du Formateur <span className="text-text-muted">(optionnelle)</span>
            </label>
            <textarea
              id="approval-note"
              rows={3}
              maxLength={2000}
              disabled={!approvable || isApproving}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Ex. : Conforme au Programme d'études en vigueur après vérification des heures."
              className="w-full rounded-md border border-border bg-surface px-3 py-2 text-xs text-text-primary placeholder:text-text-muted outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt disabled:bg-surface-secondary"
            />
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <button
            type="button"
            onClick={onBackToReview}
            className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-surface px-4 text-sm font-medium text-text-primary transition-colors hover:bg-surface-secondary"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Revenir à la révision</span>
          </button>

          {!isApproved && !isSuperseded ? (
            <button
              type="button"
              disabled={!approvable || isApproving}
              onClick={() => {
                void onApprove(note).catch(() => {
                  // Server error is surfaced through approveError state.
                });
              }}
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>
                {isApproving
                  ? "Approbation en cours…"
                  : `Approuver officiellement v${version?.versionNumber ?? 1}`}
              </span>
            </button>
          ) : null}
        </div>
      </section>

      <aside className="space-y-4 lg:col-span-4">
        <HoursReconciliationCard summary={hoursSummary} sourcesById={sourcesById} />
      </aside>
    </div>
  );
}
