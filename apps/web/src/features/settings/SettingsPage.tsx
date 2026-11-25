import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Construction, Power, RefreshCw, Server, ShieldCheck } from "lucide-react";
import { ApiError } from "../../api/api-client";
import { fetchAiStatus, updateAiRuntimeToggle } from "../ai-runs/ai-runs-api";
import { aiRunsKeys } from "../ai-runs/ai-runs-keys";
import {
  DISABLE_REASON_LABELS,
  KillSwitchBadge,
  MockProvenanceBadge,
  ProviderHealthBadge,
} from "../ai-runs/AiStatusBadges";

export function SettingsPage() {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [confirmMessage, setConfirmMessage] = useState<string | null>(null);

  const statusQuery = useQuery({
    queryKey: aiRunsKeys.status(),
    queryFn: fetchAiStatus,
  });

  const toggleMutation = useMutation({
    mutationFn: (nextEnabled: boolean) =>
      updateAiRuntimeToggle({
        enabled: nextEnabled,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      }),
    onSuccess: (updated) => {
      setReason("");
      setConfirmMessage(
        updated.killSwitch.runtimeEnabled
          ? "Interrupteur IA Formateur réactivé et enregistré dans le journal d'audit."
          : "Interrupteur IA Formateur désactivé et enregistré dans le journal d'audit. Les tâches en file restent conservées.",
      );
      queryClient.setQueryData(aiRunsKeys.status(), updated);
      void queryClient.invalidateQueries({ queryKey: aiRunsKeys.all });
    },
  });

  const data = statusQuery.data;
  const toggleError =
    toggleMutation.error instanceof ApiError
      ? toggleMutation.error.message
      : toggleMutation.error instanceof Error
        ? toggleMutation.error.message
        : null;

  return (
    <div className="space-y-6">
      <header className="border-b border-border pb-4">
        <nav aria-label="Fil d'Ariane" className="mb-3 flex items-center gap-2 text-xs text-text-muted">
          <Link to="/formateur/dashboard" className="hover:text-text-secondary">
            Accueil
          </Link>
          <span aria-hidden="true">›</span>
          <span className="text-text-secondary">Paramètres</span>
        </nav>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-text-primary">
              Paramètres opérationnels
            </h1>
            <p className="mt-1 text-sm text-text-secondary">
              Pilotage de l&apos;activation IA (Kill Switch à deux niveaux) et contrôle de santé du
              fournisseur local.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void statusQuery.refetch()}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Actualiser l&apos;état
          </button>
        </div>
      </header>

      {statusQuery.isError && (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-sm text-status-red-fg"
        >
          Impossible de charger l&apos;état opérationnel IA.
        </div>
      )}

      {toggleError && (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-sm text-status-red-fg"
        >
          {toggleError}
        </div>
      )}

      {confirmMessage && (
        <div
          role="status"
          className="rounded-md border border-primary-cobalt-border bg-primary-cobalt-light px-3 py-2 text-xs text-primary-cobalt"
        >
          {confirmMessage}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Card 1: Two-Layer Kill Switch */}
        <section
          aria-label="Activation IA — Kill Switch"
          className="rounded-lg border border-border bg-surface p-5 shadow-xs space-y-4 lg:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
                <Power className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-text-primary">
                  Activation IA (Kill Switch)
                </h2>
                <p className="text-xs text-text-secondary">
                  Disponibilité effective = verrous serveur + interrupteur Formateur.
                </p>
              </div>
            </div>
            {data && <KillSwitchBadge effectiveEnabled={data.killSwitch.effectiveEnabled} />}
          </div>

          {statusQuery.isPending || !data ? (
            <p className="text-sm text-text-muted">Lecture de la configuration serveur…</p>
          ) : (
            <div className="space-y-4">
              {/* Layer 1: Environment hard gates */}
              <div className="rounded-md border border-border bg-surface-secondary/40 p-3.5 space-y-2 text-xs">
                <p className="font-semibold text-text-primary">
                  Niveau 1 — Verrous serveur (variables d&apos;environnement, redémarrage requis)
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="flex items-center justify-between rounded-sm border border-border bg-surface px-3 py-2">
                    <span className="text-text-secondary">API serveur</span>
                    <span className="font-mono font-medium text-text-primary">
                      {data.killSwitch.envApiEnabled ? "Autorisé" : "Bloqué"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-sm border border-border bg-surface px-3 py-2">
                    <span className="text-text-secondary">Moteur IA Python</span>
                    <span className="font-mono font-medium text-text-primary">
                      {data.killSwitch.envEngineEnabled === true
                        ? "Autorisé"
                        : data.killSwitch.envEngineEnabled === false
                          ? "Bloqué"
                          : "Injoignable"}
                    </span>
                  </div>
                </div>
                {!data.killSwitch.canToggleRuntime && (
                  <p className="text-status-yellow-fg">
                    Un verrou serveur est désactivé ou le moteur IA est injoignable : un Formateur
                    ne peut pas contourner ce verrou depuis l&apos;interface.
                  </p>
                )}
              </div>

              {/* Disablement reasons */}
              {data.killSwitch.disableReasons.length > 0 && (
                <div className="rounded-md border border-status-yellow-border bg-status-yellow-light/70 p-3 text-xs text-status-yellow-fg space-y-1">
                  <p className="font-semibold">Raison(s) de désactivation active(s) :</p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {data.killSwitch.disableReasons.map((r) => (
                      <li key={r}>{DISABLE_REASON_LABELS[r]}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Layer 2: Formateur PostgreSQL runtime toggle */}
              <div className="rounded-md border border-border bg-surface p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-text-primary">
                      Niveau 2 — Interrupteur Formateur (persistant PostgreSQL, sans redémarrage)
                    </p>
                    <p className="mt-0.5 text-xs text-text-muted">
                      État enregistré :{" "}
                      <span className="font-medium text-text-primary">
                        {data.killSwitch.runtimeEnabled ? "Activé" : "Désactivé"}
                      </span>
                      {data.killSwitch.runtimeUpdatedAt
                        ? ` · modifié le ${new Date(data.killSwitch.runtimeUpdatedAt).toLocaleString("fr-FR")}`
                        : ""}
                    </p>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="kill-switch-reason"
                    className="mb-1 block text-xs font-medium text-text-primary"
                  >
                    Motif de modification (journalisé dans l&apos;audit, optionnel)
                  </label>
                  <input
                    id="kill-switch-reason"
                    type="text"
                    maxLength={300}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Ex. Maintenance matérielle ou reprise des exécutions"
                    className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <p className="text-[11px] text-text-muted">
                    L&apos;authentification, les matières, le Studio Curriculum et le parsing
                    déterministe (<span className="font-mono">/parse</span>) restent toujours
                    opérationnels.
                  </p>
                  <button
                    type="button"
                    disabled={toggleMutation.isPending}
                    onClick={() => {
                      setConfirmMessage(null);
                      toggleMutation.mutate(!data.killSwitch.runtimeEnabled);
                    }}
                    className={
                      data.killSwitch.runtimeEnabled
                        ? "h-9 rounded-md border border-status-red-border bg-surface px-4 text-sm font-medium text-status-red-fg transition-colors hover:bg-status-red-light disabled:cursor-not-allowed disabled:opacity-60"
                        : "h-9 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
                    }
                  >
                    {toggleMutation.isPending
                      ? "Enregistrement…"
                      : data.killSwitch.runtimeEnabled
                        ? "Désactiver l'IA"
                        : "Réactiver l'IA"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Card 2: Provider Health (strictly separate read-only card) */}
        <section
          aria-label="Santé du fournisseur d'inférence"
          className="rounded-lg border border-border bg-surface p-5 shadow-xs space-y-4 lg:col-span-5"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-surface-secondary text-text-secondary">
                <Server className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-text-primary">
                  Santé du fournisseur IA
                </h2>
                <p className="text-xs text-text-secondary">
                  Lecture seule — indépendant du Kill Switch.
                </p>
              </div>
            </div>
            {data && <ProviderHealthBadge status={data.providerHealth.status} />}
          </div>

          {statusQuery.isPending || !data ? (
            <p className="text-sm text-text-muted">Vérification du fournisseur…</p>
          ) : (
            <div className="space-y-3 text-xs">
              {data.providerHealth.isMock && <MockProvenanceBadge />}

              <dl className="space-y-2 rounded-md border border-border bg-surface-secondary/40 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-text-muted">Fournisseur configuré</dt>
                  <dd className="font-mono font-medium text-text-primary">
                    {data.providerHealth.provider ?? "—"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-text-muted">Modèle actif</dt>
                  <dd className="font-mono font-medium text-text-primary">
                    {data.providerHealth.model ?? "—"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-text-muted">File Redis</dt>
                  <dd className="font-mono font-medium text-text-primary">
                    {data.queueHealth.redisStatus === "healthy" ? "Opérationnelle" : "Indisponible"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-text-muted">Boîte d&apos;envoi en attente</dt>
                  <dd className="font-mono font-medium text-text-primary tabular-nums">
                    {data.queueHealth.pendingOutboxCount}
                  </dd>
                </div>
              </dl>

              {data.providerHealth.detail && (
                <p className="text-text-secondary">{data.providerHealth.detail}</p>
              )}

              <div className="flex items-center gap-2 rounded-md border border-border-light bg-surface-secondary/30 p-3 text-[11px] text-text-muted">
                <ShieldCheck className="h-4 w-4 shrink-0 text-primary-cobalt" aria-hidden="true" />
                <span>
                  Aucun appel cloud : l&apos;inférence pilote reste strictement locale.
                </span>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Honest future-ticket placeholders (zero fake controls) */}
      <section className="rounded-lg border border-border bg-surface p-5 shadow-xs space-y-3">
        <div className="flex items-center gap-2">
          <Construction className="h-4 w-4 text-text-muted" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-text-primary">
            Autres réglages prévus dans les étapes suivantes
          </h2>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3 text-xs">
          <div className="rounded-md border border-border bg-surface-secondary/40 p-3.5">
            <p className="font-medium text-text-primary">Inventaire d&apos;équipement</p>
            <p className="mt-1 text-text-muted">
              Espace en préparation — livré avec l&apos;atelier TP et la vérification de
              faisabilité matérielle.
            </p>
          </div>
          <div className="rounded-md border border-border bg-surface-secondary/40 p-3.5">
            <p className="font-medium text-text-primary">Seuils de soutien configurables</p>
            <p className="mt-1 text-text-muted">
              Espace en préparation — livré avec le tableau de soutien selon les critères du Guide
              d&apos;Évaluation.
            </p>
          </div>
          <div className="rounded-md border border-border bg-surface-secondary/40 p-3.5">
            <p className="font-medium text-text-primary">Rétention &amp; suppression gouvernée</p>
            <p className="mt-1 text-text-muted">
              Espace en préparation — livré avec la politique institutionnelle de rétention.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
