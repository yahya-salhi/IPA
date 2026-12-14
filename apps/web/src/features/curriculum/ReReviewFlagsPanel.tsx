import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, CheckCircle2, Flag } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CurriculumReReviewFlagDto, ReReviewResolutionTrigger } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { sessionTemplateKeys } from "../../api/session-templates";
import { fetchReReviewFlags, resolveReReviewFlag } from "./curriculum-api";
import { curriculumKeys } from "./curriculum-keys";
import { formatFrenchDateTime } from "./curriculum-view-model";

const TRIGGER_LABELS: Record<ReReviewResolutionTrigger, string> = {
  structural_acknowledged: "Révision structurelle confirmée par le Formateur",
  compatibility_confirmed: "Compatibilité de l'amendement confirmée",
  superseded_by_amendment: "Remplacé par une nouvelle version approuvée de l'amendement",
  template_re_review_acknowledged: "Révision du modèle de séance confirmée par le Formateur",
};

interface ReReviewFlagsPanelProps {
  subjectId: string;
  onNavigateToAmendment: (amendmentId: string) => void;
}

export function ReReviewFlagsPanel({ subjectId, onNavigateToAmendment }: ReReviewFlagsPanelProps) {
  const queryClient = useQueryClient();
  const [resolvingFlagId, setResolvingFlagId] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");

  const flagsQuery = useQuery({
    queryKey: curriculumKeys.reReviewFlags(subjectId),
    queryFn: () => fetchReReviewFlags(subjectId),
    enabled: subjectId !== "",
  });

  const resolveMutation = useMutation({
    mutationFn: ({ flagId, note }: { flagId: string; note: string }) =>
      resolveReReviewFlag(flagId, note),
    onSuccess: async (resolved) => {
      setResolvingFlagId(null);
      setResolutionNote("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: curriculumKeys.reReviewFlagsRoot(subjectId) }),
        resolved.targetType === "session_template"
          ? queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.all })
          : Promise.resolve(),
        resolved.sessionTemplateId
          ? queryClient.invalidateQueries({
              queryKey: sessionTemplateKeys.detail(resolved.sessionTemplateId),
            })
          : Promise.resolve(),
      ]);
    },
  });

  const flags = flagsQuery.data ?? [];
  const openStructural = flags.filter(
    (f) =>
      f.status === "pending_re_review" &&
      (f.targetType === "module" || f.targetType === "sequence" || f.targetType === "seance"),
  );
  const openSessionTemplates = flags.filter(
    (f) => f.status === "pending_re_review" && f.targetType === "session_template",
  );
  const openAmendments = flags.filter(
    (f) => f.status === "pending_re_review" && f.targetType === "amendment",
  );
  const resolvedFlags = flags.filter((f) => f.status === "resolved");

  function renderResolvedItem(flag: CurriculumReReviewFlagDto) {
    return (
      <li
        key={flag.id}
        className="rounded-md border border-border bg-surface-secondary/30 p-3 text-xs space-y-1"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium text-text-primary">
            v{flag.fromVersionNumber} → v{flag.toVersionNumber} ·{" "}
            <span className="font-mono uppercase text-text-secondary">{flag.targetType}</span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] text-text-secondary">
            <CheckCircle2 className="h-3 w-3 text-primary-cobalt" aria-hidden="true" />
            <span>Résolu</span>
          </span>
        </div>
        <p className="text-text-secondary">{flag.changeSummary}</p>
        <p className="text-[11px] text-text-muted">
          {flag.resolutionTrigger ? TRIGGER_LABELS[flag.resolutionTrigger] : "Résolu"}
          {flag.resolvedAt ? ` · ${formatFrenchDateTime(flag.resolvedAt)}` : ""}
          {flag.resolutionNote ? ` — « ${flag.resolutionNote} »` : ""}
        </p>
      </li>
    );
  }

  return (
    <section
      aria-label="Signalements de révision suite aux progressions de versions"
      className="rounded-lg border border-border bg-surface p-5 shadow-xs space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3">
        <div>
          <div className="flex items-center gap-2">
            <Flag className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
            <h2 className="text-lg font-semibold tracking-tight text-text-primary">
              Signalements de révision (séances futures par défaut)
            </h2>
          </div>
          <p className="mt-1 text-xs text-text-secondary">
            Les signalements structurels (modules, séquences, séances) et les signalements de
            compatibilité d'amendements sont traités indépendamment : confirmer un amendement ne
            résout jamais un signalement structurel, et inversement.
          </p>
        </div>
        <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
          {openStructural.length + openSessionTemplates.length + openAmendments.length} ouvert(s) ·{" "}
          {resolvedFlags.length} résolu(s)
        </span>
      </div>

      {resolveMutation.error ? (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-xs text-status-red-fg"
        >
          {resolveMutation.error instanceof ApiError
            ? resolveMutation.error.message
            : "Impossible de résoudre ce signalement."}
        </div>
      ) : null}

      {flagsQuery.isPending ? (
        <p className="text-sm text-text-secondary">Chargement des signalements de révision…</p>
      ) : flagsQuery.error ? (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-4 py-3 text-xs text-status-red-fg"
        >
          {flagsQuery.error instanceof ApiError
            ? flagsQuery.error.message
            : "Impossible de charger les signalements de révision."}
        </div>
      ) : flags.length === 0 ? (
        <p className="text-xs text-text-muted">
          Aucun signalement de révision enregistré pour cette matière. Des signalements sont générés
          automatiquement lorsqu'une nouvelle version officielle approuvée remplace une version
          antérieure.
        </p>
      ) : (
        <div className="space-y-5">
          {/* Open structural flags */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-text-primary">
              Révisions structurelles officielles en attente ({openStructural.length})
            </h3>
            {openStructural.length === 0 ? (
              <p className="text-xs text-text-muted">Aucun signalement structurel en attente.</p>
            ) : (
              <ul className="space-y-2">
                {openStructural.map((flag) => (
                  <li
                    key={flag.id}
                    className="rounded-md border border-status-yellow-border bg-status-yellow-light/40 p-3 text-xs space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-text-primary">
                        <AlertTriangle
                          className="h-3.5 w-3.5 text-status-yellow-fg"
                          aria-hidden="true"
                        />
                        <span>
                          v{flag.fromVersionNumber} → v{flag.toVersionNumber} ·{" "}
                          <span className="font-mono uppercase">{flag.targetType}</span>
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-text-muted">
                        {flag.targetKey}
                      </span>
                    </div>
                    <p className="text-text-primary">{flag.changeSummary}</p>

                    {resolvingFlagId === flag.id ? (
                      <div className="space-y-2 border-t border-status-yellow-border/50 pt-2">
                        <label
                          htmlFor={`resolve-flag-${flag.id}`}
                          className="block font-medium text-text-primary"
                        >
                          Justification de prise en compte (obligatoire)
                        </label>
                        <input
                          id={`resolve-flag-${flag.id}`}
                          type="text"
                          value={resolutionNote}
                          onChange={(e) => setResolutionNote(e.target.value)}
                          placeholder="Ex. : Changement d'horaire vérifié pour les prochaines séances."
                          className="h-8 w-full rounded border border-border bg-surface px-2.5 text-xs text-text-primary outline-none focus:ring-2 focus:ring-primary-cobalt"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={
                              resolveMutation.isPending || resolutionNote.trim().length === 0
                            }
                            onClick={() => {
                              resolveMutation.mutate({
                                flagId: flag.id,
                                note: resolutionNote.trim(),
                              });
                            }}
                            className="h-8 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-white hover:bg-primary-cobalt-hover disabled:opacity-60"
                          >
                            Valider la révision structurelle
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResolvingFlagId(null);
                              setResolutionNote("");
                            }}
                            className="h-8 rounded-md border border-border bg-surface px-3 text-xs text-text-secondary hover:bg-surface-secondary"
                          >
                            Annuler
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setResolvingFlagId(flag.id);
                          setResolutionNote("");
                        }}
                        className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary"
                      >
                        Marquer comme révisé
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Open session template re-review flags (Ticket 08 — distinct from official structural flags) */}
          {openSessionTemplates.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-text-primary">
                Modèles de séances en attente de révision ({openSessionTemplates.length})
              </h3>
              <ul className="space-y-2">
                {openSessionTemplates.map((flag) => (
                  <li
                    key={flag.id}
                    className="rounded-md border border-border bg-surface-secondary/40 p-3 text-xs space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-text-primary">
                        <AlertTriangle
                          className="h-3.5 w-3.5 text-status-yellow-fg"
                          aria-hidden="true"
                        />
                        <span>
                          v{flag.fromVersionNumber} → v{flag.toVersionNumber} · Modèle de séance
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-text-muted">
                        {flag.targetKey}
                      </span>
                    </div>
                    <p className="text-text-secondary">{flag.changeSummary}</p>

                    <div className="flex flex-wrap items-center gap-2">
                      {flag.sessionTemplateId ? (
                        <Link
                          to={`/formateur/sessions/${flag.sessionTemplateId}`}
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-primary-cobalt-fg transition-colors hover:bg-primary-cobalt-hover"
                        >
                          <span>Ouvrir le modèle de séance</span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      ) : null}
                      {resolvingFlagId === flag.id ? null : (
                        <button
                          type="button"
                          onClick={() => {
                            setResolvingFlagId(flag.id);
                            setResolutionNote("");
                          }}
                          className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary"
                        >
                          Confirmer la révision du modèle
                        </button>
                      )}
                    </div>

                    {resolvingFlagId === flag.id ? (
                      <div className="space-y-2 border-t border-border pt-2">
                        <label
                          htmlFor={`resolve-template-flag-${flag.id}`}
                          className="block font-medium text-text-primary"
                        >
                          Justification de révision du modèle (obligatoire)
                        </label>
                        <input
                          id={`resolve-template-flag-${flag.id}`}
                          type="text"
                          value={resolutionNote}
                          onChange={(e) => setResolutionNote(e.target.value)}
                          placeholder="Ex. : Nouveau modèle préparé sur la version active."
                          className="h-8 w-full rounded border border-border bg-surface px-2.5 text-xs text-text-primary outline-none focus:ring-2 focus:ring-primary-cobalt"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={
                              resolveMutation.isPending || resolutionNote.trim().length === 0
                            }
                            onClick={() => {
                              resolveMutation.mutate({
                                flagId: flag.id,
                                note: resolutionNote.trim(),
                              });
                            }}
                            className="h-8 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-primary-cobalt-fg hover:bg-primary-cobalt-hover disabled:opacity-60"
                          >
                            Valider la révision du modèle
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResolvingFlagId(null);
                              setResolutionNote("");
                            }}
                            className="h-8 rounded-md border border-border bg-surface px-3 text-xs text-text-secondary hover:bg-surface-secondary"
                          >
                            Annuler
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* Open amendment compatibility flags */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-text-primary">
              Amendements Formateur en attente de confirmation de compatibilité (
              {openAmendments.length})
            </h3>
            {openAmendments.length === 0 ? (
              <p className="text-xs text-text-muted">
                Aucun amendement en attente de vérification de compatibilité.
              </p>
            ) : (
              <ul className="space-y-2">
                {openAmendments.map((flag) => (
                  <li
                    key={flag.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface-secondary/40 p-3 text-xs"
                  >
                    <div className="space-y-1">
                      <p className="font-semibold text-text-primary">
                        v{flag.fromVersionNumber} → v{flag.toVersionNumber} · Amendement Formateur
                      </p>
                      <p className="text-text-secondary">{flag.changeSummary}</p>
                    </div>
                    {flag.targetId ? (
                      <button
                        type="button"
                        onClick={() => onNavigateToAmendment(flag.targetId!)}
                        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-white hover:bg-primary-cobalt-hover"
                      >
                        <span>Examiner dans Enrichissement</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Historical resolved flags */}
          {resolvedFlags.length > 0 ? (
            <div className="space-y-2 border-t border-border pt-3">
              <h3 className="text-xs font-semibold text-text-primary">
                Historique des révisions résolues ({resolvedFlags.length})
              </h3>
              <ul className="space-y-2">{resolvedFlags.map(renderResolvedItem)}</ul>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
