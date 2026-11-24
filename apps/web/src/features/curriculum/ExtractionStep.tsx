import { ArrowLeft, ArrowRight, FileWarning, Play } from "lucide-react";
import type { ExtractionResponse, SourceDocument } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { partitionCurriculumIssues, summarizeHoursState } from "./curriculum-view-model";
import { AiProposalTag } from "./ProvenanceBadge";

interface ExtractionStepProps {
  sources: readonly SourceDocument[];
  subjectPlannedHours: number;
  extraction: ExtractionResponse | undefined;
  isExtracting: boolean;
  extractError: unknown;
  onBackToUpload: () => void;
  onRunExtraction: () => void;
  onProceedToReview: () => void;
}

export function ExtractionStep({
  sources,
  subjectPlannedHours,
  extraction,
  isExtracting,
  extractError,
  onBackToUpload,
  onRunExtraction,
  onProceedToReview,
}: ExtractionStepProps) {
  const version = extraction?.version;
  const isApproved = version?.status === "approved";
  const isStale = Boolean(version?.staleRevision);
  const errorMessage =
    extractError instanceof ApiError
      ? extractError.message
      : extractError
        ? "L'extraction a échoué. Vérifiez que le moteur d'extraction est disponible."
        : null;

  const partitioned = extraction ? partitionCurriculumIssues(extraction.issues) : null;
  const hours = extraction
    ? summarizeHoursState(extraction.proposal, extraction.issues, subjectPlannedHours)
    : null;

  return (
    <section
      aria-label="Étape 2 : Analyse d'extraction"
      className="rounded-lg border border-border bg-surface p-6 shadow-xs space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-text-primary">
            2. Analyse synchrone et proposition structurée
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            L'analyse lit directement les documents texte (PDF, DOCX, XLSX) dans les limites de
            taille et de pages configurées. Aucun OCR n'est exécuté : toute page scannée est
            signalée comme bloquante.
          </p>
        </div>

        <button
          type="button"
          disabled={sources.length === 0 || isExtracting}
          onClick={onRunExtraction}
          className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Play className="h-4 w-4" aria-hidden="true" />
          <span>
            {isExtracting
              ? "Analyse en cours…"
              : extraction
                ? "Relancer une nouvelle extraction"
                : "Lancer l'analyse d'extraction"}
          </span>
        </button>
      </div>

      {sources.length === 0 ? (
        <div className="rounded-md border border-status-yellow-border bg-status-yellow-light p-4 text-sm text-status-yellow-fg">
          Aucun document officiel déposé pour cette matière. Revenez à l'étape précédente pour
          téléverser le PDM et les guides officiels.
        </div>
      ) : null}

      {isExtracting ? (
        <div
          role="status"
          className="rounded-md border border-border bg-surface-secondary p-4 text-sm text-text-secondary"
        >
          Analyse synchrone de {sources.length} document(s) en cours… Ne fermez pas cette page.
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-md border border-status-red-border bg-status-red-light p-4 text-sm text-status-red-fg"
        >
          <FileWarning className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">Impossible d'extraire les sources</p>
            <p className="mt-1">{errorMessage}</p>
          </div>
        </div>
      ) : null}

      {extraction && partitioned && hours ? (
        <div
          className={
            isApproved
              ? "rounded-lg border border-border bg-surface p-5 space-y-3"
              : "rounded-lg border border-dashed border-synthesis-purple-border bg-synthesis-purple-light/40 p-5 space-y-3"
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            {isApproved ? (
              <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
                Version officielle approuvée
              </span>
            ) : (
              <AiProposalTag
                label={
                  isStale
                    ? "[Proposition extraite — Obsolète après modification des sources]"
                    : "[Proposition extraite — À valider]"
                }
              />
            )}
            {version ? (
              <span className="font-mono text-xs text-text-muted">
                Version v{version.versionNumber}
              </span>
            ) : null}
          </div>

          <h3 className="text-sm font-semibold text-text-primary">
            Structure extraite pour validation Formateur
          </h3>

          <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            <div className="rounded-md border border-border bg-surface p-3">
              <dt className="text-text-muted">Modules</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums text-text-primary">
                {extraction.proposal.modules.length}
              </dd>
            </div>
            <div className="rounded-md border border-border bg-surface p-3">
              <dt className="text-text-muted">Séquences</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums text-text-primary">
                {extraction.proposal.sequences.length}
              </dd>
            </div>
            <div className="rounded-md border border-border bg-surface p-3">
              <dt className="text-text-muted">Compétences</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums text-text-primary">
                {extraction.proposal.competencies.length}
              </dd>
            </div>
            <div className="rounded-md border border-border bg-surface p-3">
              <dt className="text-text-muted">Blocages / Avert.</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums text-text-primary">
                {partitioned.openBlockers.length} / {partitioned.warnings.length}
              </dd>
            </div>
          </dl>

          <p className="text-xs text-text-secondary">
            Total officiel extrait :{" "}
            <strong className="text-text-primary">
              {hours.officialTotal.kind === "present"
                ? `${hours.officialTotal.value} h (avec provenance officielle)`
                : hours.officialTotal.kind === "conflict"
                  ? "Conflit entre sources officielles"
                  : "Aucun total officiel détecté dans les sources"}
            </strong>{" "}
            · Somme des modules :{" "}
            <strong className="text-text-primary">
              {hours.moduleHoursSum} h
              {hours.modulesWithMissingHoursCount > 0
                ? ` (${hours.modulesWithMissingHoursCount} module(s) sans durée validée)`
                : ""}
            </strong>{" "}
            · Durée prévue Formateur :{" "}
            <strong className="text-text-primary">{hours.subjectPlannedHours} h</strong>
          </p>
        </div>
      ) : (
        <div className="rounded-md border border-border bg-surface-secondary/40 p-4 text-xs text-text-secondary">
          Aucune version extraite sélectionnée. Lancez l'analyse pour créer une proposition traçable
          rattachée à vos documents officiels.
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <button
          type="button"
          onClick={onBackToUpload}
          className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-surface px-4 text-sm font-medium text-text-primary transition-colors hover:bg-surface-secondary"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Retour aux sources</span>
        </button>

        <button
          type="button"
          disabled={!extraction}
          onClick={onProceedToReview}
          className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          <span>Réviser et corriger</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
