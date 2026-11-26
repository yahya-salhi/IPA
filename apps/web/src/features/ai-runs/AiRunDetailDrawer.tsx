import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Clock, RefreshCw, ShieldAlert, X } from "lucide-react";
import { ApiError } from "../../api/api-client";
import { fetchAiRunDetail, retryAiRun } from "./ai-runs-api";
import { aiRunsKeys } from "./ai-runs-keys";
import {
  AiRunStatusBadge,
  CITATION_REASON_LABELS,
  MockProvenanceBadge,
} from "./AiStatusBadges";

interface AiRunDetailDrawerProps {
  runId: string;
  effectiveAiEnabled: boolean;
  onClose: () => void;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("fr-FR", {
    dateStyle: "short",
    timeStyle: "medium",
  });
}

export function AiRunDetailDrawer({
  runId,
  effectiveAiEnabled,
  onClose,
}: AiRunDetailDrawerProps) {
  const queryClient = useQueryClient();

  const detailQuery = useQuery({
    queryKey: aiRunsKeys.detail(runId),
    queryFn: () => fetchAiRunDetail(runId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "queued" || status === "running" ? 2000 : false;
    },
  });

  const retryMutation = useMutation({
    mutationFn: () => retryAiRun(runId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: aiRunsKeys.all });
    },
  });

  const run = detailQuery.data;
  const retryError =
    retryMutation.error instanceof ApiError
      ? retryMutation.error.message
      : retryMutation.error instanceof Error
        ? retryMutation.error.message
        : null;

  return (
    <aside
      aria-label="Détail de l'exécution IA"
      className="rounded-lg border border-border bg-surface p-5 shadow-xs space-y-5"
    >
      <div className="flex items-start justify-between gap-3 border-b border-border pb-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold text-text-primary">
              Détail d&apos;exécution
            </h2>
            {run && <AiRunStatusBadge status={run.status} />}
            {run?.isMock && <MockProvenanceBadge />}
          </div>
          <p className="font-mono text-xs text-text-muted break-all">{runId}</p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer le panneau de détail"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-surface text-text-secondary hover:bg-surface-secondary hover:text-text-primary"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {detailQuery.isPending && (
        <p className="text-sm text-text-muted">Chargement de la provenance et des événements…</p>
      )}

      {detailQuery.isError && (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-sm text-status-red-fg"
        >
          {detailQuery.error instanceof Error
            ? detailQuery.error.message
            : "Impossible de charger le détail de cette exécution."}
        </div>
      )}

      {run && (
        <div className="space-y-5">
          {retryError && (
            <div
              role="alert"
              className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-xs text-status-red-fg"
            >
              {retryError}
            </div>
          )}

          {/* Provenance metadata grid */}
          <div className="grid grid-cols-1 gap-3 rounded-md border border-border bg-surface-secondary/40 p-3.5 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <span className="text-text-muted">Workflow</span>
              <p className="mt-0.5 font-mono font-medium text-text-primary">{run.workflow}</p>
            </div>
            <div>
              <span className="text-text-muted">Matière</span>
              <p className="mt-0.5 font-medium text-text-primary">
                {run.subjectCode ? `${run.subjectCode} — ${run.subjectName ?? ""}` : run.subjectId}
              </p>
            </div>
            <div>
              <span className="text-text-muted">Fournisseur / Modèle</span>
              <p className="mt-0.5 font-mono font-medium text-text-primary">
                {run.provider ?? "—"} / {run.model ?? "—"}
              </p>
            </div>
            <div>
              <span className="text-text-muted">Époque & Tentatives</span>
              <p className="mt-0.5 font-mono font-medium text-text-primary tabular-nums">
                Époque {run.retryEpoch} · Tentative {run.attemptNumber}/{run.maxAttempts}
              </p>
            </div>
            <div>
              <span className="text-text-muted">Prompt / Schéma</span>
              <p className="mt-0.5 font-mono text-text-primary">
                {run.promptVersion ?? "—"} · v{run.schemaVersion ?? "—"}
              </p>
            </div>
            <div>
              <span className="text-text-muted">Créée le</span>
              <p className="mt-0.5 text-text-primary">{formatDateTime(run.createdAt)}</p>
            </div>
            <div>
              <span className="text-text-muted">Démarrée le</span>
              <p className="mt-0.5 text-text-primary">{formatDateTime(run.startedAt)}</p>
            </div>
            <div>
              <span className="text-text-muted">Terminée le</span>
              <p className="mt-0.5 text-text-primary">{formatDateTime(run.completedAt)}</p>
            </div>
          </div>

          {/* Error + Manual Retry for eligible failed runs */}
          {run.status === "failed" && (
            <div className="rounded-md border border-status-red-border bg-status-red-light/70 p-4 space-y-3">
              <div className="flex items-start gap-2.5 text-status-red-fg">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div className="text-xs space-y-1">
                  <p className="font-semibold">
                    Échec de l&apos;exécution ({run.errorCode ?? "WORKFLOW_FAILED"})
                  </p>
                  <p>{run.errorMessage ?? "Une erreur est survenue pendant le traitement."}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-status-red-border/60 pt-3">
                <p className="text-xs text-status-red-fg">
                  La relance manuelle crée une nouvelle époque d&apos;exécution (époque{" "}
                  {run.retryEpoch + 1}) tout en conservant l&apos;historique immuable de l&apos;époque{" "}
                  {run.retryEpoch}.
                </p>
                <button
                  type="button"
                  disabled={!effectiveAiEnabled || retryMutation.isPending}
                  onClick={() => retryMutation.mutate()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-white shadow-sm hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  {retryMutation.isPending
                    ? "Relance…"
                    : `Réessayer (époque ${run.retryEpoch + 1})`}
                </button>
              </div>
            </div>
          )}

          {/* Warnings */}
          {run.warnings.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-text-primary">
                Avertissements ({run.warnings.length})
              </h3>
              <ul className="space-y-1.5">
                {run.warnings.map((warning, idx) => (
                  <li
                    key={`${warning.code}-${idx}`}
                    className="rounded-md border border-status-yellow-border bg-status-yellow-light/70 px-3 py-2 text-xs text-status-yellow-fg"
                  >
                    <span className="font-mono font-semibold">[{warning.code}]</span>{" "}
                    {warning.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Verified vs Rejected citations */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-md border border-border bg-surface p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
                  <CheckCircle2 className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
                  Citations vérifiées ({run.verifiedSources.length})
                </h3>
                <span className="font-mono text-[10px] text-text-muted">
                  identité & périmètre uniquement
                </span>
              </div>
              <p className="text-[11px] text-text-muted">
                Vérification serveur d&apos;identité, de matière, de version sélectionnée et de
                repère — ne constitue pas une preuve sémantique automatique.
              </p>
              {run.verifiedSources.length === 0 ? (
                <p className="text-xs text-text-muted">
                  Aucune citation vérifiée enregistrée pour l&apos;époque {run.retryEpoch}.
                </p>
              ) : (
                <ul className="space-y-2">
                  {run.verifiedSources.map((src) => (
                    <li
                      key={src.id}
                      className="rounded-md border border-border-light bg-surface-secondary/40 p-2.5 text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1 font-mono text-[11px] text-text-secondary">
                        <span>
                          {src.originalFilename ??
                            (src.documentVersionId
                              ? src.documentVersionId.slice(0, 8)
                              : src.amendmentId
                                ? `Amendement ${src.amendmentId.slice(0, 8)}`
                                : "Source")}
                          {src.versionNumber ? ` · v${src.versionNumber}` : ""}
                        </span>
                        <span>
                          {src.location ??
                            (src.pageNumber ? `page ${src.pageNumber}` : src.section ?? "—")}
                        </span>
                      </div>
                      <p className="text-text-primary">{src.claim}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-md border border-border bg-surface p-3.5 space-y-2.5">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
                <ShieldAlert className="h-4 w-4 text-status-yellow-fg" aria-hidden="true" />
                Citations rejetées / non vérifiées ({run.rejectedCitations.length})
              </h3>
              <p className="text-[11px] text-text-muted">
                Jamais persistées comme sources de confiance ; conservées ici pour audit Formateur.
              </p>
              {run.rejectedCitations.length === 0 ? (
                <p className="text-xs text-text-muted">Aucune citation rejetée.</p>
              ) : (
                <ul className="space-y-2">
                  {run.rejectedCitations.map((rej, idx) => (
                    <li
                      key={`${rej.documentVersionId}-${idx}`}
                      className="rounded-md border border-status-yellow-border bg-status-yellow-light/50 p-2.5 text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-mono text-[11px] font-semibold text-status-yellow-fg">
                          {CITATION_REASON_LABELS[rej.reason] ?? rej.reason}
                        </span>
                        <span className="font-mono text-[10px] text-text-muted">
                          {rej.documentVersionId.slice(0, 12)}
                        </span>
                      </div>
                      <p className="text-text-primary">{rej.claim}</p>
                      <p className="text-[11px] text-status-yellow-fg">{rej.detail}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Checkpoints & event timeline */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-md border border-border bg-surface p-3.5 space-y-2">
              <h3 className="text-sm font-semibold text-text-primary">
                Points de contrôle durables ({run.checkpoints.length})
              </h3>
              {run.checkpoints.length === 0 ? (
                <p className="text-xs text-text-muted">Aucun point de contrôle validé.</p>
              ) : (
                <ul className="space-y-1.5 text-xs">
                  {run.checkpoints.map((cp) => (
                    <li
                      key={cp.id}
                      className="flex items-center justify-between gap-2 rounded-sm border border-border-light bg-surface-secondary/40 px-2.5 py-1.5"
                    >
                      <span className="font-mono text-text-primary">
                        #{cp.checkpointOrder} {cp.checkpointKey}
                      </span>
                      <span className="font-mono text-[11px] text-text-muted">
                        e{cp.retryEpoch} · a{cp.attemptNumber}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-md border border-border bg-surface p-3.5 space-y-2">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
                <Clock className="h-4 w-4 text-text-muted" aria-hidden="true" />
                Journal d&apos;événements ({run.events.length})
              </h3>
              {run.events.length === 0 ? (
                <p className="text-xs text-text-muted">Aucun événement enregistré.</p>
              ) : (
                <ul className="max-h-48 space-y-1.5 overflow-y-auto text-xs">
                  {run.events.map((ev) => (
                    <li
                      key={ev.id}
                      className="flex items-center justify-between gap-2 border-b border-border-light pb-1.5 last:border-b-0"
                    >
                      <span className="font-mono text-text-primary">{ev.event}</span>
                      <span className="shrink-0 font-mono text-[11px] text-text-muted">
                        e{ev.retryEpoch} · a{ev.attemptNumber} · {formatDateTime(ev.occurredAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
