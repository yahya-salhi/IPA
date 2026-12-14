import { useState } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CurriculumReReviewFlagDto } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { sessionTemplateKeys } from "../../api/session-templates";
import { resolveReReviewFlag } from "../curriculum/curriculum-api";
import { curriculumKeys } from "../curriculum/curriculum-keys";

interface TemplateReReviewBannerProps {
  subjectId: string;
  flags: readonly CurriculumReReviewFlagDto[];
  /** Optional filter when rendered inside a single SessionPlanStudioPage (5B). */
  sessionTemplateId?: string;
}

export function TemplateReReviewBanner({
  subjectId,
  flags,
  sessionTemplateId,
}: TemplateReReviewBannerProps) {
  const queryClient = useQueryClient();
  const [activeFlagId, setActiveFlagId] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");

  const resolveMutation = useMutation({
    mutationFn: ({ flagId, note }: { flagId: string; note: string }) =>
      resolveReReviewFlag(flagId, note),
    onSuccess: async (resolved) => {
      setActiveFlagId(null);
      setResolutionNote("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.all }),
        resolved.sessionTemplateId
          ? queryClient.invalidateQueries({
              queryKey: sessionTemplateKeys.detail(resolved.sessionTemplateId),
            })
          : Promise.resolve(),
        queryClient.invalidateQueries({ queryKey: curriculumKeys.reReviewFlagsRoot(subjectId) }),
      ]);
    },
  });

  const pendingTemplateFlags = flags.filter(
    (flag) =>
      flag.status === "pending_re_review" &&
      flag.targetType === "session_template" &&
      (sessionTemplateId === undefined || flag.sessionTemplateId === sessionTemplateId),
  );

  if (pendingTemplateFlags.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Signalements de révision des modèles de séances"
      className="rounded-lg border border-status-yellow-border bg-status-yellow-light/60 p-4 space-y-3"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle
          className="mt-0.5 h-5 w-5 shrink-0 text-status-yellow-fg"
          aria-hidden="true"
        />
        <div className="space-y-1 text-xs">
          <h2 className="text-sm font-semibold text-text-primary">
            Révision requise après remplacement de version du curriculum (
            {pendingTemplateFlags.length})
          </h2>
          <p className="text-text-secondary">
            Une nouvelle version officielle du curriculum a remplacé la version sur laquelle ces
            modèles de séances étaient épinglés. Les modèles historiques restent consultables en
            lecture seule ; confirmez chaque signalement après vérification pour vos prochaines
            séances.
          </p>
        </div>
      </div>

      {resolveMutation.error ? (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-xs text-status-red-fg"
        >
          {resolveMutation.error instanceof ApiError
            ? resolveMutation.error.message
            : "Impossible d'enregistrer la prise en compte du signalement."}
        </div>
      ) : null}

      <ul className="space-y-2">
        {pendingTemplateFlags.map((flag) => {
          const isEditing = activeFlagId === flag.id;
          return (
            <li
              key={flag.id}
              className="rounded-md border border-status-yellow-border/80 bg-surface p-3 text-xs space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-text-primary">
                    {flag.targetKey}
                  </span>
                  <span className="rounded-sm border border-border bg-surface-secondary px-1.5 py-0.5 font-mono text-[11px] text-text-secondary">
                    v{flag.fromVersionNumber} → v{flag.toVersionNumber}
                  </span>
                </div>
                {!isEditing ? (
                  <button
                    type="button"
                    onClick={() => {
                      resolveMutation.reset();
                      setActiveFlagId(flag.id);
                      setResolutionNote("");
                    }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-primary-cobalt" aria-hidden="true" />
                    <span>Confirmer la révision</span>
                  </button>
                ) : null}
              </div>

              <p className="text-text-secondary">{flag.changeSummary}</p>

              {isEditing ? (
                <div className="space-y-2 border-t border-border-light pt-2">
                  <label
                    htmlFor={`template-rereview-note-${flag.id}`}
                    className="block font-medium text-text-primary"
                  >
                    Justification de révision du modèle (obligatoire)
                  </label>
                  <textarea
                    id={`template-rereview-note-${flag.id}`}
                    rows={2}
                    maxLength={2000}
                    value={resolutionNote}
                    onChange={(event) => setResolutionNote(event.target.value)}
                    placeholder="Ex. : Nouveau modèle créé sur la version v2 pour les prochaines séances."
                    className="w-full rounded-md border border-border bg-surface px-3 py-2 text-xs text-text-primary placeholder:text-text-muted outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={resolveMutation.isPending || resolutionNote.trim().length === 0}
                      onClick={() => {
                        resolveMutation.mutate({
                          flagId: flag.id,
                          note: resolutionNote.trim(),
                        });
                      }}
                      className="h-8 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-primary-cobalt-fg shadow-xs transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {resolveMutation.isPending
                        ? "Enregistrement…"
                        : "Valider la révision du modèle"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        resolveMutation.reset();
                        setActiveFlagId(null);
                        setResolutionNote("");
                      }}
                      className="h-8 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-secondary"
                    >
                      Annuler
                    </button>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
