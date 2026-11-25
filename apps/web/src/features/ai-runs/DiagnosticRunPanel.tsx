import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FlaskConical, Play } from "lucide-react";
import { ApiError } from "../../api/api-client";
import { fetchSubjectSources } from "../curriculum/curriculum-api";
import { curriculumKeys } from "../curriculum/curriculum-keys";
import { fetchSubjects } from "../subjects/subject-api";
import { subjectKeys } from "../subjects/subject-keys";
import { createAiRun } from "./ai-runs-api";
import { aiRunsKeys } from "./ai-runs-keys";

interface DiagnosticRunPanelProps {
  effectiveAiEnabled: boolean;
  onRunQueued: (runId: string) => void;
}

export function DiagnosticRunPanel({
  effectiveAiEnabled,
  onRunQueued,
}: DiagnosticRunPanelProps) {
  const queryClient = useQueryClient();
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>("");
  const [selectedVersionIds, setSelectedVersionIds] = useState<string[]>([]);
  const [diagnosticNote, setDiagnosticNote] = useState<string>("");
  const [queuedNotice, setQueuedNotice] = useState<string | null>(null);

  const subjectsQuery = useQuery({
    queryKey: subjectKeys.list(),
    queryFn: () => fetchSubjects(),
  });

  const activeSubjects = (subjectsQuery.data ?? []).filter((s) => s.status === "active");
  const effectiveSubjectId = selectedSubjectId || activeSubjects[0]?.id || "";

  const sourcesQuery = useQuery({
    queryKey: curriculumKeys.sources(effectiveSubjectId),
    queryFn: () => fetchSubjectSources(effectiveSubjectId),
    enabled: Boolean(effectiveSubjectId),
  });

  const sources = sourcesQuery.data ?? [];

  const submitMutation = useMutation({
    mutationFn: () => {
      const idempotencyKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? `diag-${crypto.randomUUID()}`
          : `diag-${Date.now()}`;
      return createAiRun(
        {
          workflow: "source_grounding_check",
          subjectId: effectiveSubjectId,
          sourceDocumentVersionIds: selectedVersionIds,
          ...(diagnosticNote.trim() ? { diagnosticNote: diagnosticNote.trim() } : {}),
        },
        idempotencyKey,
      );
    },
    onSuccess: (created) => {
      setQueuedNotice(
        `Exécution ${created.runId.slice(0, 8)} acceptée en file (HTTP 202 — traitement asynchrone en cours, non encore terminée).`,
      );
      setDiagnosticNote("");
      void queryClient.invalidateQueries({ queryKey: aiRunsKeys.all });
      onRunQueued(created.runId);
    },
  });

  function handleSubjectChange(nextSubjectId: string) {
    setSelectedSubjectId(nextSubjectId);
    setSelectedVersionIds([]);
    setQueuedNotice(null);
    submitMutation.reset();
  }

  function toggleVersion(versionId: string) {
    setSelectedVersionIds((prev) =>
      prev.includes(versionId) ? prev.filter((id) => id !== versionId) : [...prev, versionId],
    );
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQueuedNotice(null);
    if (!effectiveSubjectId || selectedVersionIds.length === 0) return;
    submitMutation.mutate();
  }

  const errorMessage =
    submitMutation.error instanceof ApiError
      ? submitMutation.error.message
      : submitMutation.error instanceof Error
        ? submitMutation.error.message
        : null;

  return (
    <section
      aria-label="Diagnostic d'ancrage documentaire"
      className="rounded-lg border border-border bg-surface p-5 shadow-xs space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
            <FlaskConical className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-text-primary">
              Test opérationnel — Diagnostic d&apos;ancrage documentaire (
              <span className="font-mono text-xs">source_grounding_check</span>)
            </h2>
            <p className="mt-1 text-xs text-text-secondary">
              Exerce l&apos;infrastructure réelle (API → boîte d&apos;envoi PostgreSQL → BullMQ →
              travailleur → moteur Python → vérification serveur des citations). Cet outil vérifie
              le socle technique et ne génère pas de contenu de séance.
            </p>
          </div>
        </div>
      </div>

      {!effectiveAiEnabled && (
        <div
          role="alert"
          className="rounded-md border border-status-yellow-border bg-status-yellow-light px-3 py-2 text-xs text-status-yellow-fg"
        >
          L&apos;IA est actuellement désactivée : le lancement de nouvelles exécutions est bloqué
          côté serveur (<span className="font-mono">AI_DISABLED</span>). Le parsing déterministe
          des documents de curriculum reste pleinement opérationnel.
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-sm text-status-red-fg"
        >
          {errorMessage}
        </div>
      )}

      {queuedNotice && (
        <div
          role="status"
          className="rounded-md border border-primary-cobalt-border bg-primary-cobalt-light px-3 py-2 text-xs text-primary-cobalt"
        >
          {queuedNotice}
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-5">
          <div>
            <label
              htmlFor="diag-subject"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Matière autorisée
            </label>
            <select
              id="diag-subject"
              value={effectiveSubjectId}
              onChange={(e) => handleSubjectChange(e.target.value)}
              disabled={subjectsQuery.isPending || activeSubjects.length === 0}
              className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
            >
              {activeSubjects.length === 0 ? (
                <option value="">Aucune matière active disponible</option>
              ) : (
                activeSubjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.code} — {subject.name}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label
              htmlFor="diag-note"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Note diagnostique (optionnelle)
            </label>
            <input
              id="diag-note"
              type="text"
              maxLength={300}
              value={diagnosticNote}
              onChange={(e) => setDiagnosticNote(e.target.value)}
              placeholder="Ex. Vérification post-déploiement LAN"
              className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
            />
          </div>
        </div>

        <div className="space-y-2 lg:col-span-7">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-text-primary">
              Versions de documents sources persistées à vérifier ({selectedVersionIds.length}{" "}
              sélectionnée{selectedVersionIds.length > 1 ? "s" : ""})
            </span>
            {sources.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setSelectedVersionIds(
                    selectedVersionIds.length === sources.length
                      ? []
                      : sources.map((s) => s.versionId),
                  )
                }
                className="text-xs font-medium text-primary-cobalt hover:underline"
              >
                {selectedVersionIds.length === sources.length
                  ? "Tout désélectionner"
                  : "Tout sélectionner"}
              </button>
            )}
          </div>

          {sourcesQuery.isPending ? (
            <p className="rounded-md border border-border bg-surface-secondary/50 p-3 text-xs text-text-muted">
              Chargement des sources persistées…
            </p>
          ) : sources.length === 0 ? (
            <p className="rounded-md border border-border bg-surface-secondary/50 p-3 text-xs text-text-muted">
              Aucun document source téléversé pour cette matière. Téléversez d&apos;abord une source
              dans le Studio Curriculum.
            </p>
          ) : (
            <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-md border border-border bg-surface-secondary/30 p-2.5">
              {sources.map((doc) => {
                const checked = selectedVersionIds.includes(doc.versionId);
                return (
                  <label
                    key={doc.versionId}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-border-light bg-surface px-3 py-2 text-xs hover:bg-surface-secondary/50"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleVersion(doc.versionId)}
                        className="h-4 w-4 rounded border-border text-primary-cobalt focus:ring-primary-cobalt"
                      />
                      <span className="truncate font-medium text-text-primary">
                        {doc.originalFilename}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-text-muted">
                      {doc.category} · v{doc.versionNumber}
                    </span>
                  </label>
                );
              })}
            </div>
          )}

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={
                !effectiveAiEnabled ||
                !effectiveSubjectId ||
                selectedVersionIds.length === 0 ||
                submitMutation.isPending
              }
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              {submitMutation.isPending
                ? "Mise en file…"
                : "Lancer le diagnostic d'ancrage"}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
