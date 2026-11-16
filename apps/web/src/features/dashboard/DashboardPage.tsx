import { useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileUp,
  FolderTree,
  Layers,
  Plus,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ApiError } from "../../api/api-client";
import { fetchSubjects } from "../subjects/subject-api";
import { subjectKeys } from "../subjects/subject-keys";

/** View strip labels — only « Vue Globale » has content today; the rest stay disabled. */
const upcomingViews = ["Modules", "Séquences", "Séances", "Compétences", "Historique"] as const;

function ProgressRing({ percent, valueLabel }: { percent: number; valueLabel: string }) {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const arc = Math.max(0, Math.min(100, percent)) / 100;

  return (
    <div className="relative h-32 w-32 shrink-0">
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle
          cx="60"
          cy="60"
          r={radius}
          fill="none"
          strokeWidth="10"
          className="stroke-surface-secondary"
        />
        <circle
          cx="60"
          cy="60"
          r={radius}
          fill="none"
          strokeWidth="10"
          strokeLinecap="round"
          className="stroke-primary-cobalt"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - arc)}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-semibold tracking-tight text-text-primary">
          {percent}&nbsp;%
        </span>
        <span className="text-xs text-text-muted">{valueLabel}</span>
      </div>
    </div>
  );
}

/**
 * Formateur landing — transcribed from the approved « Gestion du Programme »
 * mockup (context/designs/Tableau de bord pédagogique IA.png) through the
 * registry's Design References, with only honest data: real subjects and
 * planned hours from the API, a zero progression ring, and explicit empty
 * states where the features land in later tickets. No invented figures.
 */
export function DashboardPage() {
  const subjectsQuery = useQuery({
    queryKey: subjectKeys.list(),
    queryFn: () => fetchSubjects(),
  });

  const subjects = subjectsQuery.data ?? [];
  const activeSubject = subjects[0];
  const totalPlannedHours = subjects.reduce((sum, subject) => sum + subject.plannedHours, 0);
  const realizedHours = 0; // No séances exist yet — honest zero until planning lands.

  // No override → the first subject starts expanded (mockup: module 1 open).
  const [expandedOverride, setExpandedOverride] = useState<string | null | undefined>(undefined);
  const expandedSubjectId =
    expandedOverride !== undefined ? expandedOverride : (subjects[0]?.id ?? null);

  if (subjectsQuery.isPending) {
    return (
      <section className="rounded-lg border border-border bg-surface p-8 text-sm text-text-secondary shadow-sm">
        Chargement du programme…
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

  return (
    <div className="space-y-6">
      {/* Page header — Gestion du Programme (mockup-faithful, no hero banner) */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <nav
            aria-label="Fil d’Ariane"
            className="mb-3 flex items-center gap-2 text-xs text-text-muted"
          >
            <Link to="/formateur/dashboard" className="transition-colors hover:text-text-secondary">
              Accueil
            </Link>
            <span aria-hidden="true">›</span>
            <span className="text-text-secondary">Tableau de bord</span>
          </nav>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-text-primary">
              Gestion du Programme
            </h1>
            {subjects.length > 0 && (
              <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
                Curriculum à importer
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-text-secondary">
            {activeSubject
              ? `${activeSubject.name} – ${activeSubject.plannedHours} heures`
              : "Préparez vos matières, importez les référentiels officiels et suivez l'avancement du programme."}
          </p>
        </div>

        {subjects.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/formateur/curriculum"
              className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-white px-4 text-sm font-medium text-text-primary transition-colors hover:bg-surface-secondary"
            >
              <FileUp className="h-4 w-4 text-text-muted" aria-hidden="true" />
              Importer les documents
            </Link>
            <Link
              to="/formateur/subjects/new"
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Nouvelle matière
            </Link>
          </div>
        )}
      </div>

      {subjects.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface p-12 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-secondary text-text-muted">
            <FolderTree className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-lg font-semibold tracking-tight text-text-primary">
            Aucune matière active
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-text-secondary">
            La gestion du programme s'exécute dans le contexte d'une matière officielle. Créez
            d'abord une matière pour y déposer son PDM et ses guides pédagogiques.
          </p>
          <div className="mt-6">
            <Link
              to="/formateur/subjects/new"
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Créer une matière
            </Link>
          </div>
        </div>
      ) : (
        <>
          {/* View strip — mockup tabs; only « Vue Globale » exists today */}
          <div>
            <div
              aria-label="Vues du programme"
              className="flex flex-wrap items-center gap-1 border-b border-border"
            >
              <button
                type="button"
                aria-current="true"
                className="rounded-md border-b-2 border-primary-cobalt px-3 py-2 text-sm font-medium text-primary-cobalt"
              >
                Vue Globale
              </button>
              {upcomingViews.map((view) => (
                <button
                  key={view}
                  type="button"
                  disabled
                  className="rounded-md border-b-2 border-transparent px-3 py-2 text-sm font-medium text-text-muted disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {view}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-text-muted">
              Les vues détaillées s'activeront avec l'import du curriculum et la planification des
              séances.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Structure du Programme — real subjects; curriculum slots are honest */}
            <section className="rounded-lg border border-border bg-surface shadow-sm lg:col-span-8">
              <div className="flex items-center gap-2 border-b border-border px-5 py-3.5">
                <Layers className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-text-primary">Structure du Programme</h2>
                <span className="ml-auto text-xs text-text-muted">
                  {subjects.length} matière{subjects.length > 1 ? "s" : ""}
                </span>
              </div>
              <div className="p-3">
                <div className="space-y-1">
                  {subjects.map((subject) => {
                    const isExpanded = subject.id === expandedSubjectId;
                    return (
                      <div key={subject.id}>
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedOverride(isExpanded ? null : subject.id)}
                          className="flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left transition-colors hover:bg-surface-secondary"
                        >
                          {isExpanded ? (
                            <ChevronDown
                              className="h-4 w-4 shrink-0 text-text-muted"
                              aria-hidden="true"
                            />
                          ) : (
                            <ChevronRight
                              className="h-4 w-4 shrink-0 text-text-muted"
                              aria-hidden="true"
                            />
                          )}
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
                            <BookOpen className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-text-primary">
                              {subject.code} · {subject.name}
                            </span>
                            <span className="block text-xs text-text-muted">
                              Référentiel officiel — PDM · Guide Pédagogique · Guide d'Évaluation
                            </span>
                          </span>
                          <span className="inline-flex shrink-0 items-center rounded-full border border-border bg-surface-secondary px-2 py-0.5 text-xs font-medium text-text-secondary">
                            À importer
                          </span>
                          <span className="shrink-0 text-sm font-medium text-text-secondary">
                            {subject.plannedHours} h
                          </span>
                        </button>
                        {isExpanded && (
                          <div className="ml-6 border-l border-border pb-3 pl-4">
                            <div className="rounded-md border border-dashed border-border bg-surface-secondary p-4">
                              <p className="text-xs text-text-secondary">
                                Aucun module extrait pour l'instant. Déposez le PDM, le Guide
                                Pédagogique et le Guide d'Évaluation dans le Studio Curriculum —
                                l'extraction proposera les modules, séquences et compétences, à
                                réviser avant approbation.
                              </p>
                              <Link
                                to={`/formateur/subjects/${subject.id}/curriculum`}
                                className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary-cobalt hover:underline"
                              >
                                Ouvrir le Studio Curriculum
                                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                              </Link>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            <aside className="space-y-4 lg:col-span-4">
              {/* Progression Globale — real totals, honest zero */}
              <section className="rounded-lg border border-border bg-surface p-5 shadow-sm">
                <h2 className="text-sm font-semibold text-text-primary">Progression Globale</h2>
                <div className="mt-4 flex items-center gap-5">
                  <ProgressRing percent={0} valueLabel={`0 / ${totalPlannedHours} h`} />
                  <dl className="w-full space-y-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full bg-primary-cobalt"
                        aria-hidden="true"
                      />
                      <dt className="text-text-secondary">Réalisées</dt>
                      <dd className="ml-auto font-medium text-text-primary">{realizedHours} h</dd>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full border border-primary-cobalt-border bg-primary-cobalt-light"
                        aria-hidden="true"
                      />
                      <dt className="text-text-secondary">À venir</dt>
                      <dd className="ml-auto font-medium text-text-primary">
                        {totalPlannedHours} h
                      </dd>
                    </div>
                    <div className="flex items-center gap-2">
                      <CheckCircle2
                        className="h-3.5 w-3.5 shrink-0 text-text-muted"
                        aria-hidden="true"
                      />
                      <dt className="text-text-secondary">Modules validés</dt>
                      <dd className="ml-auto font-medium text-text-primary">
                        0 / {subjects.length}
                      </dd>
                    </div>
                  </dl>
                </div>
                <p className="mt-4 text-xs text-text-muted">
                  Le suivi des heures réalisées s'activera avec la planification et le déroulement
                  des séances — aucune donnée n'est simulée.
                </p>
              </section>

              {/* Actions Rapides — one cobalt primary + neutral secondary (§11) */}
              <section className="rounded-lg border border-border bg-surface p-5 shadow-sm">
                <h2 className="text-sm font-semibold text-text-primary">Actions Rapides</h2>
                <div className="mt-4 space-y-2">
                  <Link
                    to="/formateur/curriculum"
                    className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover"
                  >
                    <FolderTree className="h-4 w-4" aria-hidden="true" />
                    Ouvrir le Studio Curriculum
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                  <Link
                    to="/formateur/subjects/new"
                    className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md border border-border bg-white px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                  >
                    <Plus className="h-4 w-4 text-text-muted" aria-hidden="true" />
                    Nouvelle matière
                  </Link>
                  <Link
                    to="/formateur/subjects"
                    className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md border border-border bg-white px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                  >
                    <BookOpen className="h-4 w-4 text-text-muted" aria-hidden="true" />
                    Voir les matières
                  </Link>
                </div>
                <p className="mt-4 text-xs text-text-muted">
                  La génération des séances s'activera après l'approbation du curriculum.
                </p>
              </section>
            </aside>

            {/* Échéancier + Dernières Activités — real empty states */}
            <section className="rounded-lg border border-border bg-surface p-5 shadow-sm lg:col-span-7">
              <div className="flex items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                  <CalendarDays className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
                  Échéancier
                </h2>
                <Link
                  to="/formateur/sessions"
                  className="text-xs font-medium text-primary-cobalt hover:underline"
                >
                  Voir tout
                </Link>
              </div>
              <div className="mt-4 rounded-md border border-border bg-surface-secondary p-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-surface text-slate-grey">
                    <CalendarCheck className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-sm text-text-secondary">
                      Aucune séance planifiée. L'échéancier se remplira après la génération et la
                      planification des séances.
                    </p>
                    <p className="mt-1 text-xs text-text-muted">Aucune donnée n'est simulée.</p>
                  </div>
                </div>
              </div>
            </section>

            <section className="rounded-lg border border-border bg-surface p-5 shadow-sm lg:col-span-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                <Clock className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
                Dernières Activités
              </h2>
              <div className="mt-4 rounded-md border border-border bg-surface-secondary p-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-surface text-slate-grey">
                    <Clock className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-sm text-text-secondary">
                      Les approubations, retouches et générations du programme apparaîtront ici.
                    </p>
                    <p className="mt-1 text-xs text-text-muted">Aucune donnée n'est simulée.</p>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
