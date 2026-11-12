import { BookOpen, CalendarCheck, FolderTree, LineChart, Plus, Users } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { fetchSubjects } from "../subjects/subject-api";
import { subjectKeys } from "../subjects/subject-keys";

const cardClasses = "rounded-lg border border-border bg-surface p-5 shadow-sm";

/**
 * Formateur landing page — the mockup dashboard structure (context/designs/,
 * see the registry's Design References) with only honest data: real subject
 * counts from the API, and explicit empty states where the features land in
 * later tickets (curriculum import, séances, cohorts). No invented figures.
 */
export function DashboardPage() {
  const subjectsQuery = useQuery({
    queryKey: subjectKeys.list(),
    queryFn: () => fetchSubjects(),
  });

  const subjectCount = subjectsQuery.data?.length;

  return (
    <div className="space-y-6">
      {/* Welcome banner — token-pure take on the mockup hero: void indigo with
          soft cobalt/cyan accents (color-mix on the theme variables). */}
      <section className="relative overflow-hidden rounded-lg bg-void-indigo p-8 shadow-sm">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(520px 220px at 88% 15%, color-mix(in srgb, var(--color-tutor-cyan) 16%, transparent), transparent 65%), radial-gradient(480px 260px at 12% 95%, color-mix(in srgb, var(--color-primary-cobalt) 38%, transparent), transparent 60%)",
          }}
        />
        <div className="relative">
          <h1 className="text-2xl font-semibold tracking-tight text-text-inverted">
            Bienvenue sur votre Assistant Pédagogique IA
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-text-inverted-muted">
            Préparez vos matières, importez le curriculum officiel et suivez vos apprenants — une
            plateforme locale, au service de la formation.
          </p>
          <Link
            to="/formateur/subjects/new"
            className="mt-5 inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Nouvelle matière
          </Link>
        </div>
      </section>

      {/* KPI row — the mockup's four stat cards with the data that exists today. */}
      <section
        aria-label="Indicateurs clés"
        className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4"
      >
        <div className={cardClasses}>
          <div className="flex items-start gap-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
              <BookOpen className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-2xl font-semibold tracking-tight text-text-primary">
                {subjectsQuery.isPending ? "…" : (subjectCount ?? "—")}
              </p>
              <p className="text-sm text-text-secondary">Matières actives</p>
              <p className="mt-0.5 text-xs text-text-muted">
                Créées et gérées dans l'onglet Matières
              </p>
            </div>
          </div>
        </div>

        <div className={cardClasses}>
          <div className="flex items-start gap-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
              <FolderTree className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p>
                <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
                  À importer
                </span>
              </p>
              <p className="mt-1 text-sm text-text-secondary">Curriculum</p>
              <p className="mt-0.5 text-xs text-text-muted">
                PDM · Guide Pédagogique · Guide d'Évaluation
              </p>
            </div>
          </div>
        </div>

        <div className={cardClasses}>
          <div className="flex items-start gap-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
              <CalendarCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-2xl font-semibold tracking-tight text-text-primary">0</p>
              <p className="text-sm text-text-secondary">Séances publiées</p>
              <p className="mt-0.5 text-xs text-text-muted">Après la génération des séances</p>
            </div>
          </div>
        </div>

        <div className={cardClasses}>
          <div className="flex items-start gap-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
              <Users className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-2xl font-semibold tracking-tight text-text-primary">0</p>
              <p className="text-sm text-text-secondary">Apprenants inscrits</p>
              <p className="mt-0.5 text-xs text-text-muted">À l'ouverture des cohortes</p>
            </div>
          </div>
        </div>
      </section>

      {/* Two-column zone: real actions left, honest empty state right. */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className={cardClasses}>
          <h2 className="text-lg font-semibold tracking-tight text-text-primary">
            Actions rapides
          </h2>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Link
              to="/formateur/subjects/new"
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Nouvelle matière
            </Link>
            <Link
              to="/formateur/curriculum"
              className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-white px-4 text-sm font-medium text-text-primary transition-colors hover:bg-surface-secondary"
            >
              <FolderTree className="h-4 w-4" aria-hidden="true" />
              Ouvrir le Studio Curriculum
            </Link>
          </div>
          <p className="mt-4 text-xs text-text-muted">
            Le Studio Curriculum activera l'import du PDM, du Guide Pédagogique et du Guide
            d'Évaluation, puis la révision de la proposition d'extraction.
          </p>
        </div>

        <div className={cardClasses}>
          <h2 className="text-lg font-semibold tracking-tight text-text-primary">
            Progression & activité récente
          </h2>
          <div className="mt-4 flex items-start gap-4 rounded-md border border-border bg-surface-secondary p-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-surface text-slate-grey">
              <LineChart className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-sm text-text-secondary">
                Les indicateurs de progression, les séances publiées et l'activité récente
                apparaîtront ici.
              </p>
              <p className="mt-1 text-xs text-text-muted">
                Ils s'activeront après l'approbation du curriculum et le suivi des cohortes — aucune
                donnée n'est simulée.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
