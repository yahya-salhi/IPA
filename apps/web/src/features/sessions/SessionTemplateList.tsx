import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarDays,
  Clock,
  Layers,
  Pencil,
  Plus,
} from "lucide-react";
import type {
  CurriculumVersionHierarchyResponse,
  SessionTemplateSummary,
} from "@ipa/contracts";
import { DELIVERY_TYPE_LABELS, formatDurationMinutes } from "./plan-view-model";

interface SessionTemplateListProps {
  hierarchy: CurriculumVersionHierarchyResponse;
  templates: readonly SessionTemplateSummary[];
  pendingFlagTemplateIds: ReadonlySet<string>;
  canMutate: boolean;
  onCreateForSequence: (sequenceId: string, sourceSeanceId?: string) => void;
  onEditTemplate: (template: SessionTemplateSummary) => void;
}

function renderTemplateLifecycleBadge(template: SessionTemplateSummary) {
  if (template.currentApprovedVersionNumber !== null) {
    return (
      <span className="inline-flex items-center rounded-full border border-primary-cobalt-border bg-primary-cobalt-light px-2.5 py-0.5 text-xs font-medium text-primary-cobalt">
        Plan approuvé (v{template.currentApprovedVersionNumber})
      </span>
    );
  }
  if (template.openDraftsCount > 0) {
    return (
      <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
        {template.openDraftsCount} brouillon(s) en cours
      </span>
    );
  }
  if (template.versionsCount > 0) {
    return (
      <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-muted">
        Historique ({template.versionsCount} version(s))
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-muted">
      Aucun plan créé
    </span>
  );
}

export function SessionTemplateList({
  hierarchy,
  templates,
  pendingFlagTemplateIds,
  canMutate,
  onCreateForSequence,
  onEditTemplate,
}: SessionTemplateListProps) {
  const templatesBySequence = new Map<string, SessionTemplateSummary[]>();
  for (const template of templates) {
    const existing = templatesBySequence.get(template.sequenceId);
    if (existing) {
      existing.push(template);
    } else {
      templatesBySequence.set(template.sequenceId, [template]);
    }
  }

  if (hierarchy.modules.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-surface p-8 text-center space-y-2">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-surface-secondary text-text-muted">
          <Layers className="h-5 w-5" aria-hidden="true" />
        </div>
        <p className="text-sm font-medium text-text-primary">
          Aucun module ou séquence trouvé dans cette version du curriculum.
        </p>
        <p className="text-xs text-text-muted">
          Vérifiez la structure approuvée dans le Studio Curriculum avant de planifier vos séances.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {hierarchy.modules.map((mod) => (
        <section
          key={mod.id}
          aria-label={`Module ${mod.code}`}
          className="rounded-lg border border-border bg-surface shadow-xs overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-secondary/60 px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-sm border border-border bg-surface px-2 py-0.5 font-mono text-xs font-medium text-text-secondary">
                {mod.code}
              </span>
              <h2 className="text-base font-semibold tracking-tight text-text-primary">
                {mod.title}
              </h2>
            </div>
            {mod.plannedHours !== null ? (
              <span className="font-mono text-xs text-text-muted tabular-nums">
                Volume référentiel : {mod.plannedHours} h
              </span>
            ) : null}
          </div>

          {mod.sequences.length === 0 ? (
            <p className="px-5 py-4 text-xs text-text-muted">
              Aucune séquence rattachée à ce module.
            </p>
          ) : (
            <div className="divide-y divide-border">
              {mod.sequences.map((sequence) => {
                const sequenceTemplates = templatesBySequence.get(sequence.id) ?? [];

                return (
                  <div key={sequence.id} className="p-5 space-y-4">
                    {/* Sequence header */}
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center rounded-sm border border-border bg-surface-secondary px-2 py-0.5 font-mono text-xs text-text-secondary">
                            [Séquence {sequence.code}]
                          </span>
                          <h3 className="text-sm font-semibold text-text-primary">
                            {sequence.title}
                          </h3>
                          {sequence.plannedHours !== null ? (
                            <span className="text-xs text-text-muted tabular-nums">
                              · {sequence.plannedHours} h
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={!canMutate}
                        onClick={() => onCreateForSequence(sequence.id)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5 text-primary-cobalt" aria-hidden="true" />
                        <span>Créer un modèle</span>
                      </button>
                    </div>

                    {/* Official baseline seances — read-only reference distinct from session_templates (ADR-01) */}
                    {sequence.seances.length > 0 ? (
                      <div className="rounded-md border border-border bg-surface-secondary/35 p-3 space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-text-secondary">
                          <BookOpen className="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
                          <span>
                            Séances extraites du référentiel officiel (référence uniquement —{" "}
                            {sequence.seances.length})
                          </span>
                        </div>
                        <ul className="divide-y divide-border-light">
                          {sequence.seances.map((seance) => (
                            <li
                              key={seance.id}
                              className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-xs first:pt-0 last:pb-0"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-text-primary">{seance.title}</span>
                                <span className="font-mono text-[11px] text-text-muted tabular-nums">
                                  ({formatDurationMinutes(seance.plannedMinutes)})
                                </span>
                              </div>
                              {canMutate ? (
                                <button
                                  type="button"
                                  onClick={() => onCreateForSequence(sequence.id, seance.id)}
                                  className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-surface px-2.5 text-[11px] font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                                >
                                  <Plus className="h-3 w-3 text-primary-cobalt" aria-hidden="true" />
                                  <span>Créer depuis cette séance</span>
                                </button>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {/* Persisted session_templates */}
                    {sequenceTemplates.length === 0 ? (
                      <div className="flex items-center gap-2.5 rounded-md border border-dashed border-border bg-background px-4 py-3 text-xs text-text-muted">
                        <CalendarDays className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>
                          Aucun modèle de séance planifié pour cette séquence. Les modèles sont
                          créés à la demande par le Formateur.
                        </span>
                      </div>
                    ) : (
                      <ul className="space-y-2.5">
                        {sequenceTemplates.map((template) => {
                          const hasPendingReReview = pendingFlagTemplateIds.has(template.id);
                          return (
                            <li
                              key={template.id}
                              className="rounded-md border border-border bg-surface p-4 transition-colors hover:border-border-dark"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="space-y-1.5 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="inline-flex items-center rounded-sm border border-border bg-surface-secondary px-2 py-0.5 font-mono text-xs font-semibold text-text-primary">
                                      {template.code}
                                    </span>
                                    <span className="text-sm font-semibold text-text-primary">
                                      {template.title}
                                    </span>
                                    {renderTemplateLifecycleBadge(template)}
                                    {template.activeRun ? (
                                      <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
                                        Génération IA en cours
                                      </span>
                                    ) : null}
                                    {hasPendingReReview ? (
                                      <span className="inline-flex items-center gap-1 rounded-full border border-status-yellow-border bg-status-yellow-light px-2.5 py-0.5 text-xs font-medium text-status-yellow-fg">
                                        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                        <span>Révision requise</span>
                                      </span>
                                    ) : null}
                                  </div>

                                  {template.description ? (
                                    <p className="text-xs text-text-secondary">
                                      {template.description}
                                    </p>
                                  ) : null}

                                  <div className="flex flex-wrap items-center gap-3 text-xs text-text-muted">
                                    <span className="inline-flex items-center gap-1 tabular-nums">
                                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                      {formatDurationMinutes(template.plannedMinutes)} (
                                      {template.plannedMinutes} min)
                                    </span>
                                    <span>·</span>
                                    <span>{DELIVERY_TYPE_LABELS[template.deliveryType]}</span>
                                    <span>·</span>
                                    <span className="tabular-nums">
                                      {template.versionsCount} version(s)
                                    </span>
                                    {template.sourceSeanceId ? (
                                      <>
                                        <span>·</span>
                                        <span className="font-mono text-[11px]">
                                          Lié au référentiel
                                        </span>
                                      </>
                                    ) : null}
                                  </div>
                                </div>

                                <div className="flex shrink-0 flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={!canMutate}
                                    onClick={() => onEditTemplate(template)}
                                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Modifier</span>
                                  </button>
                                  <Link
                                    to={`/formateur/sessions/${template.id}`}
                                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-primary-cobalt-fg shadow-xs transition-colors hover:bg-primary-cobalt-hover"
                                  >
                                    <span>Ouvrir le Studio</span>
                                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                                  </Link>
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
