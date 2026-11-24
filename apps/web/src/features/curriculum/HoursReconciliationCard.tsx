import { AlertTriangle, CheckCircle2, Clock, FileCheck2, XCircle } from "lucide-react";
import type { SourceDocument } from "@ipa/contracts";
import type { HoursSummaryState } from "./curriculum-view-model";
import { ProvenanceBadges } from "./ProvenanceBadge";

export function HoursReconciliationCard({
  summary,
  sourcesById,
}: {
  summary: HoursSummaryState;
  sourcesById: ReadonlyMap<string, SourceDocument>;
}) {
  return (
    <section
      aria-label="Relevé de concordance horaire"
      className="rounded-lg border border-border bg-surface p-4 shadow-xs space-y-3"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border-light pb-2">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-text-primary">Concordance horaire</h2>
        </div>
        <span className="font-mono text-xs text-text-muted">D-15</span>
      </div>

      {/* 1. Total officiel extrait (sources officielles uniquement) */}
      <div className="rounded-md border border-border bg-surface-secondary/40 p-3 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-text-primary">Total officiel du programme</span>
          {summary.officialTotal.kind === "present" ? (
            <span className="font-semibold tabular-nums text-sm text-primary-cobalt">
              {summary.officialTotal.value} h
            </span>
          ) : summary.officialTotal.kind === "conflict" ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-status-red-border bg-status-red-light px-2 py-0.5 text-xs font-medium text-status-red-fg">
              Conflit officiel
            </span>
          ) : (
            <span className="text-xs font-medium text-text-muted">Non précisé</span>
          )}
        </div>

        {summary.officialTotal.kind === "present" ? (
          <div className="space-y-1">
            <p className="text-xs text-text-muted">Source officielle vérifiée :</p>
            <ProvenanceBadges
              references={summary.officialTotal.references}
              sourcesById={sourcesById}
            />
          </div>
        ) : summary.officialTotal.kind === "conflict" ? (
          <div className="space-y-2 pt-1">
            <p className="text-xs text-status-red-fg">
              Plusieurs documents officiels annoncent un total différent. Aucune valeur n'est
              choisie automatiquement : arbitrez ce conflit ci-contre.
            </p>
            <ul className="space-y-1">
              {summary.officialTotal.conflict.values.map((candidate) => (
                <li
                  key={`${candidate.value}:${candidate.reference.documentVersionId}:${candidate.reference.location}`}
                  className="flex flex-wrap items-center justify-between gap-1.5 rounded border border-status-red-border bg-surface p-2 text-xs"
                >
                  <span className="font-semibold tabular-nums text-text-primary">
                    {candidate.value} h
                  </span>
                  <ProvenanceBadges references={[candidate.reference]} sourcesById={sourcesById} />
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-xs text-text-secondary">
            Aucun total officiel trouvé dans les sources. Ce manque est non bloquant et la durée
            prévue Formateur ne s'y substitue jamais.
          </p>
        )}
      </div>

      {/* 2. Somme des modules extraits */}
      <div className="rounded-md border border-border bg-surface p-3 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-text-secondary">Somme des modules</span>
          <span className="font-semibold tabular-nums text-sm text-text-primary">
            {summary.moduleHoursSum} h
          </span>
        </div>

        {summary.modulesWithMissingHoursCount > 0 ? (
          <p className="text-xs text-text-muted">
            {summary.modulesWithMissingHoursCount} module(s) sans durée validée (non compté(s) comme
            0 h).
          </p>
        ) : null}

        {summary.totalHoursMismatchIssue ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-status-red-border bg-status-red-light p-2.5 text-xs text-status-red-fg"
          >
            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">Blocage déterministe : écart avec le total officiel</p>
              <p className="mt-0.5">{summary.totalHoursMismatchIssue.message}</p>
            </div>
          </div>
        ) : summary.officialTotal.kind === "present" ? (
          <div className="flex items-center gap-1.5 text-xs text-text-secondary">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary-cobalt" aria-hidden="true" />
            <span>Concorde avec le total officiel ({summary.officialTotal.value} h).</span>
          </div>
        ) : null}
      </div>

      {/* 3. Durée prévue saisie par le Formateur (séparée du référentiel officiel) */}
      <div className="rounded-md border border-border-light bg-surface-secondary/30 p-3 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="block text-xs font-medium text-text-primary">
              Durée prévue sur la matière
            </span>
            <span className="block text-xs text-text-muted">
              Prévision Formateur — non officielle
            </span>
          </div>
          <span className="font-semibold tabular-nums text-sm text-text-primary">
            {summary.subjectPlannedHours} h
          </span>
        </div>

        {summary.subjectHoursDiscrepancyIssue ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-md border border-status-yellow-border bg-status-yellow-light p-2.5 text-xs text-status-yellow-fg"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">Avertissement non bloquant</p>
              <p className="mt-0.5">{summary.subjectHoursDiscrepancyIssue.message}</p>
            </div>
          </div>
        ) : summary.officialTotal.kind === "present" ? (
          <div className="flex items-center gap-1.5 text-xs text-text-muted">
            <FileCheck2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Identique au total officiel extrait.</span>
          </div>
        ) : null}
      </div>
    </section>
  );
}
