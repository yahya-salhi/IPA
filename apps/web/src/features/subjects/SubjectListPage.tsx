import { useMemo, useState } from "react";
import {
  Archive,
  ArrowRight,
  BookOpen,
  Clock,
  Layers,
  PenLine,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type { Subject } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { deleteEmptySubject, fetchSubjects, setSubjectStatus } from "./subject-api";
import { subjectKeys } from "./subject-keys";

type SubjectFilterTab = "active" | "archived" | "all";

const STATUS_LABELS: Record<Subject["status"], string> = {
  active: "Active",
  archived: "Archivée",
};

function StatusBadge({ status }: { status: Subject["status"] }) {
  // Neutral treatment for both states: status colors stay reserved for the
  // support board (accent-restraint rules, context/07 §11).
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
        status === "active"
          ? "border-primary-cobalt-border bg-primary-cobalt-light text-primary-cobalt"
          : "border-border bg-surface-secondary text-text-muted"
      }`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("fr-FR", { dateStyle: "medium" });
}

export function SubjectListPage() {
  const queryClient = useQueryClient();
  const [filterTab, setFilterTab] = useState<SubjectFilterTab>("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const subjectsQuery = useQuery({
    queryKey: subjectKeys.list(),
    queryFn: () => fetchSubjects(),
  });

  const statusMutation = useMutation({
    mutationFn: ({ subjectId, status }: { subjectId: string; status: Subject["status"] }) =>
      setSubjectStatus(subjectId, status),
    onMutate: () => {
      deleteMutation.reset();
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: subjectKeys.all });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (subjectId: string) => deleteEmptySubject(subjectId),
    onMutate: () => {
      statusMutation.reset();
    },
    onSuccess: async () => {
      setConfirmDeleteId(null);
      await queryClient.invalidateQueries({ queryKey: subjectKeys.all });
    },
  });

  const subjects = useMemo(() => subjectsQuery.data ?? [], [subjectsQuery.data]);

  const counts = useMemo(() => {
    let activeCount = 0;
    let archivedCount = 0;
    let activePlannedHours = 0;
    for (const subject of subjects) {
      if (subject.status === "active") {
        activeCount += 1;
        activePlannedHours += subject.plannedHours;
      } else {
        archivedCount += 1;
      }
    }
    return {
      active: activeCount,
      archived: archivedCount,
      all: subjects.length,
      activePlannedHours,
    };
  }, [subjects]);

  const filteredSubjects = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();
    return subjects.filter((subject) => {
      if (filterTab !== "all" && subject.status !== filterTab) {
        return false;
      }
      if (!normalizedQuery) return true;
      const haystack = [
        subject.code,
        subject.name,
        subject.moduleNumber ? `module ${subject.moduleNumber} n° ${subject.moduleNumber}` : "",
        subject.targetAudience,
        subject.description ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [subjects, filterTab, searchQuery]);

  if (subjectsQuery.isPending) {
    return (
      <section className="rounded-lg border border-border bg-surface p-8 text-sm text-text-secondary shadow-xs">
        Chargement des matières…
      </section>
    );
  }

  if (subjectsQuery.error) {
    const message =
      subjectsQuery.error instanceof ApiError
        ? subjectsQuery.error.message
        : "Impossible de charger les matières. Réessayez.";
    return (
      <section
        role="alert"
        className="rounded-lg border border-status-red-border bg-status-red-light p-8 shadow-xs"
      >
        <h1 className="text-2xl font-semibold tracking-tight text-status-red-fg">
          Erreur de chargement
        </h1>
        <p className="mt-2 text-sm text-status-red-fg">{message}</p>
        <button
          type="button"
          onClick={() => {
            void subjectsQuery.refetch();
          }}
          className="mt-4 h-9 rounded-md border border-status-red-border bg-surface px-4 text-sm font-medium text-status-red-fg transition-colors hover:bg-surface-secondary"
        >
          Réessayer
        </button>
      </section>
    );
  }

  const mutationError = statusMutation.error ?? deleteMutation.error;
  const mutationErrorMessage =
    mutationError instanceof ApiError
      ? mutationError.message
      : mutationError
        ? "L'opération sur la matière a échoué. Réessayez."
        : null;

  const isAnyMutationPending = statusMutation.isPending || deleteMutation.isPending;

  return (
    <div className="space-y-6">
      <nav
        aria-label="Fil d’Ariane"
        className="flex flex-wrap items-center gap-2 text-xs text-text-muted"
      >
        <Link to="/formateur/dashboard" className="transition-colors hover:text-text-secondary">
          Accueil
        </Link>
        <span aria-hidden="true">›</span>
        <span className="text-text-secondary">Matières</span>
      </nav>

      {/* Structured Workspace Header matching Curriculum Studio */}
      <header className="flex flex-col gap-4 border-b border-border pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-text-primary">Matières</h1>
          <p className="mt-1 text-sm text-text-secondary">
            Créez et organisez vos matières avant d'importer, réviser et approuver leur référentiel
            officiel dans le Studio Curriculum.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/formateur/subjects/new"
            className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Nouvelle matière</span>
          </Link>
        </div>
      </header>

      {/* KPI Summary Strip */}
      <section aria-label="Synthèse des matières" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <article className="flex items-center gap-3.5 rounded-lg border border-border bg-surface p-4 shadow-xs">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
            <BookOpen className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-text-secondary">Matières actives</p>
            <p className="text-2xl font-semibold text-text-primary tabular-nums">{counts.active}</p>
            <p className="text-xs text-text-muted">Visibles dans l'espace de préparation</p>
          </div>
        </article>

        <article className="flex items-center gap-3.5 rounded-lg border border-border bg-surface p-4 shadow-xs">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
            <Clock className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-text-secondary">Heures prévues (actives)</p>
            <p className="text-2xl font-semibold text-text-primary tabular-nums">
              {counts.activePlannedHours} h
            </p>
            <p className="text-xs text-text-muted">Prévision Formateur — non officielle (D-15)</p>
          </div>
        </article>

        <article className="flex items-center gap-3.5 rounded-lg border border-border bg-surface p-4 shadow-xs">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-surface-secondary text-text-secondary">
            <Archive className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-text-secondary">Matières archivées</p>
            <p className="text-2xl font-semibold text-text-primary tabular-nums">
              {counts.archived}
            </p>
            <p className="text-xs text-text-muted">Historique officiel conservé et réactivable</p>
          </div>
        </article>
      </section>

      {mutationErrorMessage ? (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-4 py-3 text-sm text-status-red-fg"
        >
          {mutationErrorMessage}
        </div>
      ) : null}

      {subjects.length === 0 ? (
        <section className="rounded-lg border border-border bg-surface p-8 text-center shadow-xs">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-secondary text-text-muted">
            <BookOpen className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-lg font-semibold tracking-tight text-text-primary">
            Aucune matière pour l'instant
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-text-secondary">
            Créez la première matière pour importer ses sources officielles et préparer son
            curriculum.
          </p>
          <div className="mt-6">
            <Link
              to="/formateur/subjects/new"
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Créer la première matière</span>
            </Link>
          </div>
        </section>
      ) : (
        <div className="space-y-4">
          {/* Filter Tabs (matching Curriculum Studio workspace switcher) + Search */}
          <div className="flex flex-col gap-3 border-b border-border pb-3 sm:flex-row sm:items-center sm:justify-between">
            <nav
              aria-label="Filtrer les matières par statut"
              role="tablist"
              className="flex flex-wrap items-center gap-2"
            >
              {(
                [
                  ["active", `Actives (${counts.active})`],
                  ["archived", `Archivées (${counts.archived})`],
                  ["all", `Toutes (${counts.all})`],
                ] as const
              ).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  role="tab"
                  aria-selected={filterTab === tabId}
                  onClick={() => {
                    setFilterTab(tabId);
                    setConfirmDeleteId(null);
                  }}
                  className={`inline-flex h-9 items-center gap-2 rounded-md border px-3.5 text-xs font-medium transition-colors ${
                    filterTab === tabId
                      ? "border-primary-cobalt bg-primary-cobalt text-white shadow-xs"
                      : "border-border bg-surface text-text-secondary hover:bg-surface-secondary hover:text-text-primary"
                  }`}
                >
                  <span>{label}</span>
                </button>
              ))}
            </nav>

            <div className="relative w-full sm:w-80">
              <label htmlFor="subjects-search" className="sr-only">
                Rechercher une matière
              </label>
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
                aria-hidden="true"
              />
              <input
                id="subjects-search"
                type="text"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Rechercher par code, nom, module ou public…"
                className="h-9 w-full rounded-md border border-border bg-surface pl-9 pr-8 text-xs text-text-primary placeholder:text-text-muted outline-none transition-shadow focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
              />
              {searchQuery ? (
                <button
                  type="button"
                  aria-label="Effacer la recherche"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-text-muted transition-colors hover:bg-surface-secondary hover:text-text-primary"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>

          {filteredSubjects.length === 0 ? (
            <section className="rounded-lg border border-border bg-surface p-8 text-center shadow-xs">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-surface-secondary text-text-muted">
                <Layers className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="mt-3 text-base font-semibold text-text-primary">
                {searchQuery.trim()
                  ? "Aucune matière ne correspond à votre recherche"
                  : filterTab === "active"
                    ? "Aucune matière active"
                    : "Aucune matière archivée"}
              </h2>
              <p className="mx-auto mt-1 max-w-md text-xs text-text-secondary">
                {searchQuery.trim()
                  ? "Essayez un autre mot-clé ou affichez toutes les matières."
                  : filterTab === "active"
                    ? "Toutes vos matières sont actuellement archivées ou aucune n'est active."
                    : "Les matières que vous archivez apparaissent ici tout en conservant leur historique officiel."}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {searchQuery.trim() ? (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="h-8 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                  >
                    Réinitialiser la recherche
                  </button>
                ) : null}
                {filterTab !== "all" ? (
                  <button
                    type="button"
                    onClick={() => setFilterTab("all")}
                    className="h-8 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                  >
                    Afficher toutes les matières ({counts.all})
                  </button>
                ) : null}
              </div>
            </section>
          ) : (
            <section className="overflow-x-auto rounded-lg border border-border bg-surface shadow-xs">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border bg-surface-secondary/70">
                  <tr>
                    <th scope="col" className="px-4 py-3 text-xs font-semibold text-text-secondary">
                      Code & Module
                    </th>
                    <th scope="col" className="px-4 py-3 text-xs font-semibold text-text-secondary">
                      Matière
                    </th>
                    <th scope="col" className="px-4 py-3 text-xs font-semibold text-text-secondary">
                      Public cible
                    </th>
                    <th scope="col" className="px-4 py-3 text-xs font-semibold text-text-secondary">
                      Durée prévue <span className="font-normal text-text-muted">(Formateur)</span>
                    </th>
                    <th scope="col" className="px-4 py-3 text-xs font-semibold text-text-secondary">
                      Statut
                    </th>
                    <th scope="col" className="px-4 py-3 text-xs font-semibold text-text-secondary">
                      Modifiée le
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-3 text-right text-xs font-semibold text-text-secondary"
                    >
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSubjects.map((subject) => {
                    const isConfirmingDelete = confirmDeleteId === subject.id;
                    const isDeletingThis =
                      deleteMutation.isPending && deleteMutation.variables === subject.id;
                    const isTogglingThis =
                      statusMutation.isPending &&
                      statusMutation.variables?.subjectId === subject.id;
                    const canDelete = subject.canDelete === true;

                    return (
                      <tr
                        key={subject.id}
                        className="border-b border-border-light transition-colors last:border-b-0 hover:bg-surface-secondary/40"
                      >
                        <td className="px-4 py-3.5 align-top">
                          <div className="flex flex-col items-start gap-1">
                            <span className="font-mono text-xs font-semibold text-text-primary">
                              {subject.code}
                            </span>
                            {subject.moduleNumber ? (
                              <span className="inline-flex items-center rounded-sm border border-primary-cobalt-border bg-primary-cobalt-light px-1.5 py-0.5 font-mono text-[11px] font-medium text-primary-cobalt">
                                Module N° {subject.moduleNumber}
                              </span>
                            ) : (
                              <span className="font-mono text-[11px] text-text-muted">
                                Programme complet
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <p className="font-medium text-text-primary">{subject.name}</p>
                          {subject.description ? (
                            <p
                              className="mt-0.5 max-w-md truncate text-xs text-text-muted"
                              title={subject.description}
                            >
                              {subject.description}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-4 py-3.5 align-top text-xs text-text-secondary">
                          {subject.targetAudience}
                        </td>
                        <td className="px-4 py-3.5 align-top font-mono text-xs font-medium text-text-primary tabular-nums">
                          {subject.plannedHours} h
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <StatusBadge status={subject.status} />
                        </td>
                        <td className="px-4 py-3.5 align-top text-xs text-text-muted whitespace-nowrap">
                          {formatDate(subject.updatedAt)}
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          {isConfirmingDelete ? (
                            <div className="flex flex-wrap items-center justify-end gap-2 rounded-md border border-status-red-border bg-status-red-light/60 px-2.5 py-1.5 text-xs">
                              <span className="font-medium text-status-red-fg">
                                Supprimer cette matière vide ?
                              </span>
                              <button
                                type="button"
                                disabled={isAnyMutationPending}
                                onClick={() => deleteMutation.mutate(subject.id)}
                                className="inline-flex h-7 items-center rounded border border-status-red-border bg-surface px-2.5 text-xs font-medium text-status-red-fg transition-colors hover:bg-status-red-light disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                {isDeletingThis ? "Suppression…" : "Confirmer la suppression"}
                              </button>
                              <button
                                type="button"
                                disabled={isAnyMutationPending}
                                onClick={() => setConfirmDeleteId(null)}
                                className="inline-flex h-7 items-center rounded border border-border bg-surface px-2.5 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-secondary"
                              >
                                Annuler
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              <Link
                                to={`/formateur/subjects/${subject.id}/curriculum`}
                                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-primary-cobalt-border bg-primary-cobalt-light px-3 text-xs font-medium text-primary-cobalt transition-colors hover:bg-primary-cobalt hover:text-white"
                              >
                                <span>Studio Curriculum</span>
                                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                              </Link>
                              <Link
                                to={`/formateur/subjects/${subject.id}/edit`}
                                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                              >
                                <PenLine
                                  className="h-3.5 w-3.5 text-text-muted"
                                  aria-hidden="true"
                                />
                                <span>Modifier</span>
                              </Link>
                              <button
                                type="button"
                                disabled={isTogglingThis || isAnyMutationPending}
                                onClick={() =>
                                  statusMutation.mutate({
                                    subjectId: subject.id,
                                    status: subject.status === "active" ? "archived" : "active",
                                  })
                                }
                                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                {subject.status === "active" ? (
                                  <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                                ) : (
                                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                <span>
                                  {subject.status === "active" ? "Archiver" : "Réactiver"}
                                </span>
                              </button>
                              {canDelete ? (
                                <button
                                  type="button"
                                  disabled={isAnyMutationPending}
                                  onClick={() => {
                                    statusMutation.reset();
                                    deleteMutation.reset();
                                    setConfirmDeleteId(subject.id);
                                  }}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-status-red-border bg-surface px-2.5 text-xs font-medium text-status-red-fg transition-colors hover:bg-status-red-light disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Supprimer</span>
                                </button>
                              ) : null}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          )}

          <p className="text-xs text-text-muted">
            Seules les matières vides (sans documents sources, versions de curriculum ni
            amendements) peuvent être supprimées directement. Les matières disposant d'un historique
            officiel restent protégées : utilisez <strong>Archiver</strong> pour les masquer de
            l'onglet <strong>Actives</strong> tout en conservant leur traçabilité.
          </p>
        </div>
      )}
    </div>
  );
}
