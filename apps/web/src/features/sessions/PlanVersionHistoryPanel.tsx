import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight, History } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "../../api/api-client";
import { fetchPlanVersionHistory, sessionTemplateKeys } from "../../api/session-templates";
import { PLAN_AUDIT_ACTION_LABELS, formatFrenchDateTime } from "./plan-view-model";

interface PlanVersionHistoryPanelProps {
  sessionId: string;
  versionId: string;
  versionNumber: number;
  aiRunId: string | null;
}

/**
 * On-demand read-only audit timeline for `GET /api/session-templates/:sessionId/versions/:versionId/history`
 * (ADR-10 §1.3 #16). Keeps `ai_run_lifecycle` events linked via `/formateur/ai-runs`.
 */
export function PlanVersionHistoryPanel({
  sessionId,
  versionId,
  versionNumber,
  aiRunId,
}: PlanVersionHistoryPanelProps) {
  const [expanded, setExpanded] = useState(false);

  const historyQuery = useQuery({
    queryKey: sessionTemplateKeys.versionHistory(sessionId, versionId),
    queryFn: () => fetchPlanVersionHistory(sessionId, versionId),
    enabled: expanded,
  });

  const events = historyQuery.data?.events ?? [];

  return (
    <section
      aria-label={`Journal d'audit de la version v${versionNumber}`}
      className="rounded-lg border border-border bg-surface p-5 shadow-xs space-y-3"
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-text-muted" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-text-primary">
            Journal d&apos;audit — v{versionNumber}
          </h2>
        </div>
        {expanded ? (
          <ChevronDown className="h-4 w-4 text-text-muted" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-4 w-4 text-text-muted" aria-hidden="true" />
        )}
      </button>

      {expanded ? (
        <div className="space-y-3 border-t border-border pt-3">
          {historyQuery.isPending ? (
            <p className="text-xs text-text-secondary">Chargement de l&apos;historique d&apos;audit…</p>
          ) : historyQuery.isError ? (
            <div
              role="alert"
              className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-xs text-status-red-fg"
            >
              {historyQuery.error instanceof ApiError
                ? historyQuery.error.message
                : "Impossible de charger le journal d'audit de cette version."}
            </div>
          ) : events.length === 0 ? (
            <p className="text-xs text-text-muted">Aucun événement enregistré pour cette version.</p>
          ) : (
            <ul className="space-y-2">
              {events.map((event) => {
                const rejectionCategory =
                  typeof event.metadata["rejectionCategory"] === "string"
                    ? event.metadata["rejectionCategory"]
                    : null;
                const creationOrigin =
                  typeof event.metadata["creationOrigin"] === "string"
                    ? event.metadata["creationOrigin"]
                    : null;

                return (
                  <li
                    key={event.id}
                    className="rounded-md border border-border bg-surface-secondary/35 p-2.5 text-xs space-y-0.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-text-primary">
                        {PLAN_AUDIT_ACTION_LABELS[event.action]}
                      </span>
                      <span className="text-[11px] text-text-muted">
                        {formatFrenchDateTime(event.occurredAt)}
                      </span>
                    </div>
                    {creationOrigin ? (
                      <p className="font-mono text-[11px] text-text-secondary">
                        Origine : {creationOrigin}
                      </p>
                    ) : null}
                    {rejectionCategory ? (
                      <p className="font-mono text-[11px] text-status-red-fg">
                        Motif serveur : {rejectionCategory}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}

          {aiRunId ? (
            <div className="border-t border-border-light pt-2 text-xs">
              <Link
                to="/formateur/ai-runs"
                className="font-medium text-primary-cobalt hover:underline"
              >
                Voir le cycle d&apos;exécution IA associé ({aiRunId.slice(0, 8)}…) →
              </Link>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
