import { Link } from "react-router-dom";
import { AlertTriangle, BookOpen, Bot, FileCheck2, Info, X } from "lucide-react";
import type { AiRunProvenanceSummary } from "@ipa/contracts";
import { AiRunStatusBadge, MockProvenanceBadge } from "../ai-runs/AiStatusBadges";
import {
  BASELINE_KIND_LABELS,
  CITATION_TARGET_SECTION_LABELS,
  RETRIEVAL_BUCKET_STATUS_LABELS,
  SOURCE_CATEGORY_LABELS,
  formatFrenchDateTime,
} from "./plan-view-model";

interface PlanAiProvenanceDrawerProps {
  provenance: AiRunProvenanceSummary | null;
  integrityError?: string | null;
  onClose?: () => void;
}

/**
 * Layer A — Immutable read-only AI provenance panel/drawer (ADR-10 §2.5).
 * Rendered EXCLUSIVELY for AI-assisted versions (`aiRunProvenance !== null`) or when the backend
 * surfaces a fail-closed integrity error for an `ai_assisted` version.
 * Never rendered as a validation panel and never feeds Layer B approval checkboxes.
 */
export function PlanAiProvenanceDrawer({
  provenance,
  integrityError = null,
  onClose,
}: PlanAiProvenanceDrawerProps) {
  if (integrityError) {
    return (
      <section
        aria-label="Erreur d'intégrité de la provenance IA (Couche A)"
        role="alert"
        className="rounded-lg border border-status-red-border bg-status-red-light p-5 text-xs text-status-red-fg space-y-2"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Intégrité de la provenance IA compromise</span>
          </div>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer le panneau de provenance"
              className="rounded-md p-1 text-status-red-fg hover:bg-surface"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <p>{integrityError}</p>
      </section>
    );
  }

  if (provenance === null) {
    return null;
  }

  const hasNoModelCitationsWarning = provenance.historicalWarnings.some(
    (w) => w.code === "NO_MODEL_CITATIONS_PROVIDED",
  );

  return (
    <section
      aria-label="Provenance initiale de la génération IA (Couche A — lecture seule)"
      className="rounded-lg border border-border bg-surface p-5 shadow-xs space-y-4"
    >
      <div className="flex items-start justify-between gap-2 border-b border-border pb-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-text-secondary" aria-hidden="true" />
            <h2 className="text-base font-semibold tracking-tight text-text-primary">
              Provenance IA initiale (lecture seule)
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <AiRunStatusBadge status={provenance.status} />
            {provenance.isMock ? <MockProvenanceBadge /> : null}
          </div>
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la provenance IA"
            className="rounded-md p-1.5 text-text-muted transition-colors hover:bg-surface-secondary hover:text-text-primary focus:ring-2 focus:ring-primary-cobalt outline-none"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* Mandatory Layer A disclaimer (ADR-10 §2.5 verbatim) */}
      <div
        role="status"
        className="flex items-start gap-2 rounded-md border border-border bg-surface-secondary/50 p-3 text-xs text-text-secondary"
      >
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
        <p>
          Cette provenance décrit exclusivement la génération IA initiale. Elle ne représente pas
          l&apos;état de validation actuel du plan.
        </p>
      </div>

      {/* Prominent Layer A-only NO_MODEL_CITATIONS_PROVIDED notice (ADR-06 §1.6 & ADR-10 §2.5) */}
      {hasNoModelCitationsWarning ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border border-status-yellow-border bg-status-yellow-light/60 p-3 text-xs text-status-yellow-fg"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="font-semibold">Aucune citation explicite fournie par le modèle.</p>
            <p className="text-text-secondary">
              Information historique de génération (Couche A) — conservée pour traçabilité,
              indépendante des cases de confirmation de validation.
            </p>
          </div>
        </div>
      ) : null}

      {/* Execution metadata */}
      <dl className="grid grid-cols-1 gap-2 rounded-md border border-border bg-surface-secondary/35 p-3 text-xs sm:grid-cols-2">
        <div>
          <dt className="text-text-muted">Fournisseur / Modèle</dt>
          <dd className="font-mono text-text-primary">
            {provenance.provider ?? "—"} / {provenance.model ?? "—"}
          </dd>
        </div>
        <div>
          <dt className="text-text-muted">Moteur / Version</dt>
          <dd className="font-mono text-text-primary">{provenance.runtimeVersion ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-text-muted">Prompt / Schéma</dt>
          <dd className="font-mono text-text-primary">
            {provenance.promptVersion ?? "—"} · v{provenance.schemaVersion ?? "—"}
          </dd>
        </div>
        <div>
          <dt className="text-text-muted">Époque d&apos;exécution</dt>
          <dd className="font-mono text-text-primary tabular-nums">e{provenance.retryEpoch}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-text-muted">Terminée le</dt>
          <dd className="text-text-primary">{formatFrenchDateTime(provenance.completedAt)}</dd>
        </div>
      </dl>

      {/* ADR-03 Per-bucket retrieval statuses */}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold text-text-primary">
          Couverture documentaire lors de la récupération (ADR-03)
        </h3>
        <ul className="grid grid-cols-1 gap-1.5 text-xs">
          <li className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface-secondary/30 px-2.5 py-1.5">
            <span className="font-medium text-text-primary">Programme d&apos;études (PDM)</span>
            <span className="font-mono text-[11px] text-text-secondary">
              {RETRIEVAL_BUCKET_STATUS_LABELS[provenance.retrievalBucketStatuses.pdm]}
            </span>
          </li>
          <li className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface-secondary/30 px-2.5 py-1.5">
            <span className="font-medium text-text-primary">Guide Pédagogique</span>
            <span className="font-mono text-[11px] text-text-secondary">
              {
                RETRIEVAL_BUCKET_STATUS_LABELS[
                  provenance.retrievalBucketStatuses.guide_pedagogique
                ]
              }
            </span>
          </li>
          <li className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface-secondary/30 px-2.5 py-1.5">
            <span className="font-medium text-text-primary">Guide d&apos;Évaluation</span>
            <span className="font-mono text-[11px] text-text-secondary">
              {RETRIEVAL_BUCKET_STATUS_LABELS[provenance.retrievalBucketStatuses.guide_evaluation]}
            </span>
          </li>
          <li className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface-secondary/30 px-2.5 py-1.5">
            <span className="font-medium text-text-primary">Enrichissement Formateur</span>
            <span className="font-mono text-[11px] text-text-secondary">
              {
                RETRIEVAL_BUCKET_STATUS_LABELS[
                  provenance.retrievalBucketStatuses.instructor_enrichment
                ]
              }
            </span>
          </li>
        </ul>
      </div>

      {/* Verified retrieved_chunk citations */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5">
          <FileCheck2 className="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-text-primary">
            Citations de fragments documentaires vérifiées ({provenance.verifiedChunkCitations.length}
            )
          </h3>
        </div>
        {provenance.verifiedChunkCitations.length === 0 ? (
          <p className="text-xs text-text-muted">Aucun fragment documentaire cité.</p>
        ) : (
          <ul className="space-y-2">
            {provenance.verifiedChunkCitations.map((citation, idx) => (
              <li
                key={`${citation.aiRunSourceId}-${citation.citationId}-${idx}`}
                className="rounded-md border border-border bg-surface-secondary/30 p-2.5 text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-sm border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] text-text-primary">
                    {citation.origin === "official"
                      ? citation.documentCategory
                        ? SOURCE_CATEGORY_LABELS[citation.documentCategory]
                        : "Source officielle"
                      : "Enrichissement Formateur (non officiel)"}
                  </span>
                  <span className="rounded-sm border border-border bg-surface-secondary px-1.5 py-0.5 font-mono text-[10px] text-text-secondary">
                    {CITATION_TARGET_SECTION_LABELS[citation.targetSection]}
                  </span>
                  {citation.location ? (
                    <span className="font-mono text-[11px] text-text-muted">
                      {citation.location}
                    </span>
                  ) : null}
                </div>
                <p className="text-text-primary">{citation.claim}</p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Verified structured_baseline citations (distinct section — never implying retrieved chunks) */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5">
          <BookOpen className="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-text-primary">
            Références du référentiel structuré vérifiées (
            {provenance.verifiedBaselineCitations.length})
          </h3>
        </div>
        {provenance.verifiedBaselineCitations.length === 0 ? (
          <p className="text-xs text-text-muted">Aucune référence structurée citée.</p>
        ) : (
          <ul className="space-y-2">
            {provenance.verifiedBaselineCitations.map((citation, idx) => (
              <li
                key={`${citation.citationId}-${idx}`}
                className="rounded-md border border-border bg-surface-secondary/30 p-2.5 text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-sm border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] text-text-primary">
                    Référentiel officiel ({BASELINE_KIND_LABELS[citation.baselineKind]})
                  </span>
                  <span className="font-mono text-[11px] text-text-muted">
                    {citation.baselineRef}
                  </span>
                </div>
                <p className="text-text-primary">{citation.claim}</p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Historical Layer A warnings (excluding already-prominent NO_MODEL_CITATIONS_PROVIDED duplicate) */}
      {provenance.historicalWarnings.filter((w) => w.code !== "NO_MODEL_CITATIONS_PROVIDED")
        .length > 0 ? (
        <div className="space-y-1.5">
          <h3 className="text-xs font-semibold text-text-primary">
            Alertes historiques de génération (Couche A)
          </h3>
          <ul className="space-y-1.5 text-xs">
            {provenance.historicalWarnings
              .filter((w) => w.code !== "NO_MODEL_CITATIONS_PROVIDED")
              .map((warning, idx) => (
                <li
                  key={`${warning.code}-${idx}`}
                  className="rounded-md border border-border bg-surface-secondary/35 px-2.5 py-1.5"
                >
                  <span className="font-mono font-medium text-text-primary">{warning.code}</span>
                  <p className="mt-0.5 text-text-secondary">{warning.message}</p>
                </li>
              ))}
          </ul>
        </div>
      ) : null}

      {/* Unverified model-reported uncertaintiesOrGaps */}
      {provenance.uncertaintiesOrGaps.length > 0 ? (
        <div className="space-y-1.5">
          <h3 className="text-xs font-semibold text-text-primary">
            Incertitudes signalées par le modèle (observations non vérifiées)
          </h3>
          <ul className="list-disc pl-4 text-xs text-text-secondary space-y-1">
            {provenance.uncertaintiesOrGaps.map((gap, idx) => (
              <li key={`${idx}-${gap}`}>{gap}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="border-t border-border pt-3 text-xs">
        <Link
          to="/formateur/ai-runs"
          className="font-medium text-primary-cobalt hover:underline"
        >
          Consulter le journal d&apos;exécution IA ({provenance.aiRunId.slice(0, 8)}…) →
        </Link>
      </div>
    </section>
  );
}
