import { AlertTriangle, CheckCircle2, Clock, RefreshCw, ShieldAlert } from "lucide-react";
import {
  CURRENT_PLAN_VALIDATION_RULE_VERSION,
  type SessionTemplateVersionDetail,
  type TemplatePlanningBaseline,
} from "@ipa/contracts";
import {
  CITATION_TARGET_SECTION_LABELS,
  computeTotalActivityMinutes,
  formatDurationMinutes,
  formatFrenchDateTime,
  groupRequiredWarningAcknowledgements,
} from "./plan-view-model";

interface PlanValidationPanelProps {
  version: SessionTemplateVersionDetail;
  planningBaseline: TemplatePlanningBaseline;
  canRevalidate: boolean;
  isRevalidating: boolean;
  revalidateError: string | null;
  onRevalidate: () => void;
  /** Optional Tier 1 submission errors from a failed save/manual submit (strictly distinct from Tier 2). */
  tier1Errors?: readonly string[];
}

/**
 * Layer B — Authoritative current validation report panel (`PedagogicalPlanValidationReport v1.0`).
 * Strictly separated from Layer A AI provenance (ADR-10 §2.4).
 * Displays 3-way duration reconciliation, Tier 1 errors, Tier 2 blocking issues, Tier 3 review
 * warnings & post-edit drift, and the explicit `Réévaluer` action (`POST .../revalidate`).
 */
export function PlanValidationPanel({
  version,
  planningBaseline,
  canRevalidate,
  isRevalidating,
  revalidateError,
  onRevalidate,
  tier1Errors = [],
}: PlanValidationPanelProps) {
  const report = version.validationReport;
  const totalActivityMinutes = computeTotalActivityMinutes(version.content.activities);
  const plannedMinutes = version.content.plannedMinutes;
  const activityDelta = totalActivityMinutes - plannedMinutes;
  const isRuleVersionStale = report.ruleVersion !== CURRENT_PLAN_VALIDATION_RULE_VERSION;
  const isRevisionStale =
    version.validatedRevisionId !== version.revisionId || report.revisionId !== version.revisionId;
  const needsRevalidation = isRuleVersionStale || isRevisionStale;
  const warningGroups = groupRequiredWarningAcknowledgements(report);

  return (
    <section
      aria-label="Validation déterministe du plan pédagogique (Couche B)"
      className="rounded-lg border border-border bg-surface p-5 shadow-xs space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3">
        <div className="space-y-0.5">
          <h2 className="text-base font-semibold tracking-tight text-text-primary">
            Validation actuelle du plan
          </h2>
          <p className="text-xs text-text-muted">
            Règles <span className="font-mono">{report.ruleVersion}</span> · vérifié le{" "}
            {formatFrenchDateTime(report.validatedAt)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {report.canApprove ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-primary-cobalt-border bg-primary-cobalt-light px-2.5 py-0.5 text-xs font-medium text-primary-cobalt">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Éligible à l&apos;approbation</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full border border-status-red-border bg-status-red-light px-2.5 py-0.5 text-xs font-medium text-status-red-fg">
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{report.blockingCount} blocage(s)</span>
            </span>
          )}
        </div>
      </div>

      {/* Explicit Revalidate action */}
      {canRevalidate ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-secondary/40 px-3 py-2 text-xs">
          <span className="text-text-secondary">
            {needsRevalidation
              ? "Le rapport de validation doit être réévalué avant toute approbation."
              : "Relancez les vérifications déterministes sans modifier le contenu du plan."}
          </span>
          <button
            type="button"
            disabled={isRevalidating}
            onClick={onRevalidate}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRevalidating ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>{isRevalidating ? "Réévaluation…" : "Réévaluer"}</span>
          </button>
        </div>
      ) : null}

      {revalidateError ? (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-xs text-status-red-fg"
        >
          {revalidateError}
        </div>
      ) : null}

      {/* Three-way duration reconciliation (ADR-10 §2.4) */}
      <div className="rounded-md border border-border bg-surface-secondary/35 p-3 text-xs space-y-2">
        <div className="flex items-center gap-1.5 font-semibold text-text-primary">
          <Clock className="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
          <span>Réconciliation des durées (3 niveaux)</span>
        </div>
        <dl className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-text-secondary">Total activités vs. durée prévue</dt>
            <dd
              className={`font-mono font-medium tabular-nums ${
                activityDelta === 0 ? "text-text-primary" : "text-status-red-fg"
              }`}
            >
              {totalActivityMinutes} / {plannedMinutes} min (
              {activityDelta === 0
                ? "exact"
                : activityDelta > 0
                  ? `+${activityDelta} min`
                  : `${activityDelta} min`}
              )
            </dd>
          </div>

          <div className="flex items-center justify-between gap-2">
            <dt className="text-text-secondary">Référentiel officiel (Module / Séquence)</dt>
            <dd className="font-mono text-text-primary tabular-nums">
              {planningBaseline.modulePlannedHours !== null
                ? `${planningBaseline.modulePlannedHours} h`
                : "—"}{" "}
              /{" "}
              {planningBaseline.sequencePlannedHours !== null
                ? `${planningBaseline.sequencePlannedHours} h`
                : "—"}
            </dd>
          </div>

          <div className="flex items-center justify-between gap-2">
            <dt className="text-text-secondary">Séance du référentiel liée (indicatif)</dt>
            <dd className="font-mono text-text-primary tabular-nums">
              {planningBaseline.sourceSeancePlannedMinutes !== null
                ? `${formatDurationMinutes(planningBaseline.sourceSeancePlannedMinutes)} (${planningBaseline.sourceSeancePlannedMinutes} min)`
                : "Aucune séance source liée"}
            </dd>
          </div>
        </dl>
      </div>

      {/* Tier 1: Non-persistable structural submission errors (strictly distinct from Tier 2) */}
      {tier1Errors.length > 0 ? (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light p-3 text-xs text-status-red-fg space-y-1.5"
        >
          <p className="font-semibold">
            Erreurs structurelles de soumission (Niveau 1 — non enregistrées)
          </p>
          <ul className="list-disc pl-4 space-y-1">
            {tier1Errors.map((msg, idx) => (
              <li key={`${idx}-${msg}`}>{msg}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Tier 2: Blocking validation issues (hard-block approval, zero override) */}
      {report.blockingIssues.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold text-status-red-fg">
            Blocages de validation (Niveau 2 — {report.blockingIssues.length})
          </h3>
          <p className="text-xs text-text-secondary">
            L&apos;approbation est impossible tant que ces anomalies bloquantes n&apos;ont pas été
            corrigées.
          </p>
          <ul className="space-y-2">
            {report.blockingIssues.map((issue, idx) => (
              <li
                key={`${issue.code}-${issue.fieldPath}-${idx}`}
                className="rounded-md border border-status-red-border bg-status-red-light/60 p-3 text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-status-red-fg">{issue.code}</span>
                  <span className="font-mono text-[11px] text-text-muted">{issue.fieldPath}</span>
                </div>
                <p className="text-text-primary">{issue.message}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Tier 3: Review warnings & post-edit citation drift */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-text-primary">
            Avertissements de révision (Niveau 3 — {report.warningCount})
          </h3>
          {warningGroups.length > 0 ? (
            <span className="text-[11px] text-status-yellow-fg">
              {warningGroups.length} code(s) à confirmer lors de l&apos;approbation
            </span>
          ) : null}
        </div>

        {report.warnings.length === 0 && report.postEditDrift.length === 0 ? (
          <p className="text-xs text-text-muted">
            Aucun avertissement actif sur cette révision du plan.
          </p>
        ) : (
          <ul className="space-y-2">
            {report.warnings.map((warning, idx) => (
              <li
                key={`warn-${warning.code}-${warning.fieldPath}-${idx}`}
                className="rounded-md border border-status-yellow-border bg-status-yellow-light/40 p-3 text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 font-mono font-semibold text-status-yellow-fg">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{warning.code}</span>
                  </span>
                  <span className="font-mono text-[11px] text-text-muted">{warning.fieldPath}</span>
                </div>
                <p className="text-text-primary">{warning.message}</p>
                {warning.requiresInstructorReview ? (
                  <p className="text-[11px] font-medium text-status-yellow-fg">
                    Confirmation explicite du Formateur requise à l&apos;approbation.
                  </p>
                ) : null}
              </li>
            ))}

            {report.postEditDrift.map((drift, idx) => (
              <li
                key={`drift-${drift.targetSection}-${drift.fieldPath}-${idx}`}
                className="rounded-md border border-status-yellow-border bg-status-yellow-light/40 p-3 text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 font-mono font-semibold text-status-yellow-fg">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{drift.code}</span>
                  </span>
                  <span className="font-mono text-[11px] text-text-muted">
                    {CITATION_TARGET_SECTION_LABELS[drift.targetSection]}
                    {drift.objectiveId ? ` · ${drift.objectiveId}` : ""}
                  </span>
                </div>
                <p className="text-text-primary">{drift.message}</p>
                <p className="text-[11px] font-medium text-status-yellow-fg">
                  Section modifiée depuis la génération IA — confirmation requise à
                  l&apos;approbation.
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Independent Evaluation Guide review indicator */}
      {report.requiresEvaluationGuideReview ? (
        <div
          role="status"
          className="rounded-md border border-status-yellow-border bg-status-yellow-light/50 p-3 text-xs space-y-1"
        >
          <p className="font-semibold text-status-yellow-fg">
            Revue du Guide d&apos;Évaluation recommandée
          </p>
          {report.evaluationReviewReasons.length > 0 ? (
            <ul className="list-disc pl-4 text-text-primary space-y-0.5">
              {report.evaluationReviewReasons.map((reason, idx) => (
                <li key={`${idx}-${reason}`}>{reason}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
