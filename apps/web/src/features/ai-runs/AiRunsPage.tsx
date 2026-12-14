import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, Bot, CheckCircle2, Clock, Settings } from "lucide-react";
import type { AiRunStatus, AiRunWorkflow } from "@ipa/contracts";
import { fetchAiRuns, fetchAiStatus } from "./ai-runs-api";
import { aiRunsKeys } from "./ai-runs-keys";
import { AiRunDetailDrawer } from "./AiRunDetailDrawer";
import {
  AiRunStatusBadge,
  KillSwitchBadge,
  MockProvenanceBadge,
  ProviderHealthBadge,
} from "./AiStatusBadges";
import { DiagnosticRunPanel } from "./DiagnosticRunPanel";

type StatusFilter = "all" | AiRunStatus;

const STATUS_TABS: Array<{ id: StatusFilter; label: string }> = [
  { id: "all", label: "Toutes" },
  { id: "queued", label: "En file" },
  { id: "running", label: "En cours" },
  { id: "needs_review", label: "À réviser" },
  { id: "failed", label: "Échecs" },
  { id: "succeeded", label: "Réussies" },
];

const WORKFLOW_LABELS: Record<AiRunWorkflow, string> = {
  source_grounding_check: "Diagnostic d'ancrage documentaire",
  source_index_rebuild: "Indexation des sources documentaires",
  pedagogical_plan_generation: "Génération de plan pédagogique",
};

const PAGE_SIZE = 20;

export function AiRunsPage() {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [offset, setOffset] = useState(0);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  const statusQuery = useQuery({
    queryKey: aiRunsKeys.status(),
    queryFn: fetchAiStatus,
  });

  const listFilters = {
    ...(statusFilter !== "all" ? { status: statusFilter } : {}),
    limit: PAGE_SIZE,
    offset,
  };

  const runsQuery = useQuery({
    queryKey: aiRunsKeys.list(listFilters),
    queryFn: () => fetchAiRuns(listFilters),
    // Bounded active-only polling: stops automatically once all displayed runs are terminal.
    refetchInterval: (query) => (query.state.data?.hasActiveRuns ? 2000 : false),
  });

  const runs = runsQuery.data?.runs ?? [];
  const total = runsQuery.data?.total ?? 0;
  const effectiveAiEnabled = statusQuery.data?.killSwitch.effectiveEnabled ?? false;

  const activeCount = runs.filter((r) => r.status === "queued" || r.status === "running").length;
  const reviewCount = runs.filter((r) => r.status === "needs_review").length;
  const failedCount = runs.filter((r) => r.status === "failed").length;

  function handleTabChange(next: StatusFilter) {
    setStatusFilter(next);
    setOffset(0);
  }

  return (
    <div className="space-y-6">
      {/* Breadcrumb + structured header */}
      <header className="border-b border-border pb-4">
        <nav aria-label="Fil d'Ariane" className="mb-3 flex items-center gap-2 text-xs text-text-muted">
          <Link to="/formateur/dashboard" className="hover:text-text-secondary">
            Accueil
          </Link>
          <span aria-hidden="true">›</span>
          <span className="text-text-secondary">Exécutions IA</span>
        </nav>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-text-primary">
              Exécutions IA &amp; File de révision
            </h1>
            <p className="mt-1 text-sm text-text-secondary">
              Historique vérifiable des exécutions asynchrones, points de contrôle, citations
              vérifiées côté serveur et reprise sur échec.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {statusQuery.data && (
              <>
                <KillSwitchBadge effectiveEnabled={statusQuery.data.killSwitch.effectiveEnabled} />
                <ProviderHealthBadge status={statusQuery.data.providerHealth.status} />
                {statusQuery.data.providerHealth.isMock && <MockProvenanceBadge />}
              </>
            )}
            <Link
              to="/formateur/settings"
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              Paramètres IA
            </Link>
          </div>
        </div>
      </header>

      {statusQuery.isError && (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-sm text-status-red-fg"
        >
          Impossible de vérifier l&apos;état du service IA. Les exécutions en attente restent
          protégées en base PostgreSQL.
        </div>
      )}

      {statusQuery.data?.queueHealth.redisStatus === "unavailable" && (
        <div
          role="alert"
          className="rounded-md border border-status-yellow-border bg-status-yellow-light px-3 py-2 text-xs text-status-yellow-fg"
        >
          La file Redis est temporairement indisponible ({statusQuery.data.queueHealth.pendingOutboxCount}{" "}
          tâche(s) en attente dans la boîte d&apos;envoi PostgreSQL). La reprise est automatique dès
          rétablissement.
        </div>
      )}

      {/* KPI summary cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex items-center gap-3 rounded-lg border border-border bg-surface p-4 shadow-xs">
          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
            <Bot className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs text-text-secondary">Exécutions (filtre actif)</p>
            <p className="text-2xl font-semibold text-text-primary tabular-nums">{total}</p>
          </div>
        </div>

        <div className="flex items-center gap-3 rounded-lg border border-border bg-surface p-4 shadow-xs">
          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
            <Activity className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs text-text-secondary">Actives sur cette page</p>
            <p className="text-2xl font-semibold text-text-primary tabular-nums">{activeCount}</p>
          </div>
        </div>

        <div className="flex items-center gap-3 rounded-lg border border-border bg-surface p-4 shadow-xs">
          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-surface-secondary text-text-secondary">
            <Clock className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs text-text-secondary">À réviser</p>
            <p className="text-2xl font-semibold text-text-primary tabular-nums">{reviewCount}</p>
          </div>
        </div>

        <div className="flex items-center gap-3 rounded-lg border border-border bg-surface p-4 shadow-xs">
          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-surface-secondary text-text-secondary">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs text-text-secondary">Échecs</p>
            <p className="text-2xl font-semibold text-text-primary tabular-nums">{failedCount}</p>
          </div>
        </div>
      </div>

      {/* Real operational diagnostic trigger */}
      <DiagnosticRunPanel
        effectiveAiEnabled={effectiveAiEnabled}
        onRunQueued={(runId) => setSelectedRunId(runId)}
      />

      {/* Status filter tabs */}
      <div
        role="tablist"
        aria-label="Filtrer les exécutions IA par statut"
        className="flex flex-wrap items-center gap-2 border-b border-border pb-3"
      >
        {STATUS_TABS.map((tab) => {
          const active = statusFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleTabChange(tab.id)}
              className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? "border-primary-cobalt bg-primary-cobalt text-white shadow-xs"
                  : "border-border bg-surface text-text-secondary hover:bg-surface-secondary hover:text-text-primary"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {runsQuery.isError && (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-sm text-status-red-fg"
        >
          {runsQuery.error instanceof Error
            ? runsQuery.error.message
            : "Impossible de charger l'historique des exécutions IA."}
        </div>
      )}

      {/* Selected run provenance drawer */}
      {selectedRunId && (
        <AiRunDetailDrawer
          runId={selectedRunId}
          effectiveAiEnabled={effectiveAiEnabled}
          onClose={() => setSelectedRunId(null)}
        />
      )}

      {/* Runs table */}
      {runsQuery.isPending ? (
        <div className="rounded-lg border border-border bg-surface p-8 text-center text-sm text-text-muted">
          Chargement des exécutions IA…
        </div>
      ) : runs.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface p-8 text-center space-y-2">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-surface-secondary text-text-muted">
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="text-sm font-medium text-text-primary">
            Aucune exécution IA enregistrée pour ce filtre.
          </p>
          <p className="text-xs text-text-muted">
            Lancez un diagnostic d&apos;ancrage documentaire ci-dessus pour vérifier la chaîne
            asynchrone réelle.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-xs">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-secondary/70 text-xs font-semibold text-text-secondary">
                <th className="px-4 py-3">Workflow / Matière</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3">Fournisseur &amp; Modèle</th>
                <th className="px-4 py-3">Citations &amp; Alertes</th>
                <th className="px-4 py-3">Époque</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => {
                const isSelected = selectedRunId === run.id;
                return (
                  <tr
                    key={run.id}
                    className={`border-b border-border-light transition-colors last:border-b-0 hover:bg-surface-secondary/40 ${
                      isSelected ? "bg-primary-cobalt-light/30" : ""
                    }`}
                  >
                    <td className="px-4 py-3">
                      <p className="text-xs font-medium text-text-primary">
                        {WORKFLOW_LABELS[run.workflow]}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-text-muted">
                        {run.workflow}
                      </p>
                      <p className="mt-0.5 text-xs text-text-secondary">
                        {run.subjectCode ? `${run.subjectCode} — ${run.subjectName ?? ""}` : run.subjectId}
                      </p>
                      {run.sessionTemplateId ? (
                        <Link
                          to={`/formateur/sessions/${run.sessionTemplateId}`}
                          className="mt-1 inline-flex items-center text-xs font-medium text-primary-cobalt hover:underline"
                        >
                          Ouvrir la séance →
                        </Link>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <AiRunStatusBadge status={run.status} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="space-y-1">
                        <p className="font-mono text-xs text-text-primary">
                          {run.provider ?? "—"} / {run.model ?? "—"}
                        </p>
                        {run.isMock && <MockProvenanceBadge />}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-text-secondary tabular-nums">
                      <p>{run.verifiedSourcesCount} vérifiée(s)</p>
                      {(run.rejectedCitationsCount > 0 || run.warningsCount > 0) && (
                        <p className="text-status-yellow-fg">
                          {run.rejectedCitationsCount} rejetée(s) · {run.warningsCount} alerte(s)
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-text-secondary tabular-nums">
                      e{run.retryEpoch} · a{run.attemptNumber}/{run.maxAttempts}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedRunId(run.id)}
                        className="h-8 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                      >
                        Inspecter
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {total > PAGE_SIZE && (
            <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-text-secondary">
              <span>
                Affichage {offset + 1}–{Math.min(offset + runs.length, total)} sur {total}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={offset === 0}
                  onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
                  className="h-8 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Précédent
                </button>
                <button
                  type="button"
                  disabled={offset + PAGE_SIZE >= total}
                  onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
                  className="h-8 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Suivant
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
