import { Archive, BookOpen, Plus, RotateCcw } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type { Subject } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { fetchSubjects, setSubjectStatus } from "./subject-api";
import { subjectKeys } from "./subject-keys";

const STATUS_LABELS: Record<Subject["status"], string> = {
  active: "Active",
  archived: "Archivée",
};

function StatusBadge({ status }: { status: Subject["status"] }) {
  // Neutral treatment for both states: status colors stay reserved for the
  // support board (accent-restraint rules, context/07 §11).
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${
        status === "active"
          ? "border-border bg-surface-secondary text-text-secondary"
          : "border-border-light bg-surface-secondary text-text-muted"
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
  const subjectsQuery = useQuery({
    queryKey: subjectKeys.list(),
    queryFn: () => fetchSubjects(),
  });

  const statusMutation = useMutation({
    mutationFn: ({ subjectId, status }: { subjectId: string; status: Subject["status"] }) =>
      setSubjectStatus(subjectId, status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: subjectKeys.all });
    },
  });

  if (subjectsQuery.isPending) {
    return (
      <section className="rounded-lg border border-border bg-surface p-8 text-sm text-text-secondary shadow-sm">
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
      <section className="rounded-lg border border-status-red-border bg-status-red-light p-8 shadow-sm">
        <h1 className="text-2xl font-semibold tracking-tight text-status-red-fg">
          Erreur de chargement
        </h1>
        <p className="mt-2 text-sm text-status-red-fg">{message}</p>
        <button
          type="button"
          onClick={() => subjectsQuery.refetch()}
          className="mt-4 h-9 rounded-md border border-status-red-border bg-white px-4 text-sm font-medium text-status-red transition-colors hover:bg-status-red-light"
        >
          Réessayer
        </button>
      </section>
    );
  }

  const subjects = subjectsQuery.data;

  return (
    <div>
      <nav
        aria-label="Fil d’Ariane"
        className="mb-3 flex items-center gap-2 text-xs text-text-muted"
      >
        <Link to="/formateur/dashboard" className="transition-colors hover:text-text-secondary">
          Accueil
        </Link>
        <span aria-hidden="true">›</span>
        <span className="text-text-secondary">Matières</span>
      </nav>
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-text-primary">Matières</h1>
          <p className="mt-1 text-sm text-text-secondary">
            Créez et gérez les matières enseignées : code, public cible et durée prévue.
          </p>
        </div>
        <Link
          to="/formateur/subjects/new"
          className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Nouvelle matière
        </Link>
      </div>

      {statusMutation.error ? (
        <p className="mt-4 rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-sm text-status-red-fg">
          {statusMutation.error instanceof ApiError
            ? statusMutation.error.message
            : "La modification du statut a échoué. Réessayez."}
        </p>
      ) : null}

      {subjects.length === 0 ? (
        <section className="mt-6 rounded-lg border border-border bg-surface p-8 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-secondary text-text-muted">
            <BookOpen className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-lg font-semibold tracking-tight text-text-primary">
            Aucune matière pour l'instant
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-text-secondary">
            Créez la première matière pour préparer son curriculum et ses séances.
          </p>
          <div className="mt-6">
            <Link
              to="/formateur/subjects/new"
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Créer la première matière
            </Link>
          </div>
        </section>
      ) : (
        <section className="mt-6 overflow-x-auto rounded-lg border border-border bg-surface shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-surface-secondary">
              <tr>
                <th scope="col" className="px-4 py-3 text-xs font-medium text-text-secondary">
                  Code
                </th>
                <th scope="col" className="px-4 py-3 text-xs font-medium text-text-secondary">
                  Module
                </th>
                <th scope="col" className="px-4 py-3 text-xs font-medium text-text-secondary">
                  Nom
                </th>
                <th scope="col" className="px-4 py-3 text-xs font-medium text-text-secondary">
                  Public cible
                </th>
                <th scope="col" className="px-4 py-3 text-xs font-medium text-text-secondary">
                  Durée prévue
                </th>
                <th scope="col" className="px-4 py-3 text-xs font-medium text-text-secondary">
                  Statut
                </th>
                <th scope="col" className="px-4 py-3 text-xs font-medium text-text-secondary">
                  Dernière modification
                </th>
                <th scope="col" className="px-4 py-3 text-xs font-medium text-text-secondary">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {subjects.map((subject) => (
                <tr key={subject.id} className="border-b border-border-light last:border-b-0">
                  <td className="px-4 py-3 font-mono text-xs text-text-primary">{subject.code}</td>
                  <td className="px-4 py-3 font-mono text-xs text-text-secondary">
                    {subject.moduleNumber ? (
                      <span className="inline-flex items-center rounded-sm border border-primary-cobalt-border bg-primary-cobalt-light px-2 py-0.5 text-primary-cobalt">
                        N° {subject.moduleNumber}
                      </span>
                    ) : (
                      <span className="text-text-muted">Programme</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-text-primary">{subject.name}</td>
                  <td className="px-4 py-3 text-text-secondary">{subject.targetAudience}</td>
                  <td className="px-4 py-3 text-text-secondary">{subject.plannedHours} h</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={subject.status} />
                  </td>
                  <td className="px-4 py-3 text-text-muted">{formatDate(subject.updatedAt)}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-2">
                      <Link
                        to={`/formateur/subjects/${subject.id}/curriculum`}
                        className="inline-flex h-8 items-center rounded-md border border-primary-cobalt-border bg-primary-cobalt-light px-3 text-xs font-medium text-primary-cobalt transition-colors hover:bg-surface-secondary"
                      >
                        Studio Curriculum
                      </Link>
                      <Link
                        to={`/formateur/subjects/${subject.id}/edit`}
                        className="inline-flex h-8 items-center rounded-md border border-border bg-white px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                      >
                        Modifier
                      </Link>
                      <button
                        type="button"
                        disabled={
                          statusMutation.isPending &&
                          statusMutation.variables?.subjectId === subject.id
                        }
                        onClick={() =>
                          statusMutation.mutate({
                            subjectId: subject.id,
                            status: subject.status === "active" ? "archived" : "active",
                          })
                        }
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-white px-3 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {subject.status === "active" ? (
                          <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {subject.status === "active" ? "Archiver" : "Réactiver"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
