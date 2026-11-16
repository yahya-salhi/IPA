import { ArrowLeft, Construction } from "lucide-react";
import { Link } from "react-router-dom";

export interface StubPageProps {
  title: string;
  description: string;
}

/**
 * Placeholder for a Formateur workflow area that a later ticket builds
 * (ticket 03 ships the shell with stubbed areas, per its acceptance criteria).
 * The layout follows the shared page grammar — breadcrumb, page header, and an
 * honest empty-state card; the destination exists, its content does not yet.
 */
export function StubPage({ title, description }: StubPageProps) {
  return (
    <div className="space-y-6">
      <div>
        <nav
          aria-label="Fil d’Ariane"
          className="mb-3 flex items-center gap-2 text-xs text-text-muted"
        >
          <Link to="/formateur/dashboard" className="transition-colors hover:text-text-secondary">
            Accueil
          </Link>
          <span aria-hidden="true">›</span>
          <span className="text-text-secondary">{title}</span>
        </nav>
        <h1 className="text-2xl font-semibold tracking-tight text-text-primary">{title}</h1>
        <p className="mt-1 text-sm text-text-secondary">{description}</p>
      </div>

      <section className="rounded-lg border border-border bg-surface p-5 shadow-sm">
        <h2 className="text-sm font-semibold text-text-primary">Espace en préparation</h2>
        <div className="mt-4 flex items-start gap-3 rounded-md border border-border bg-surface-secondary p-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-surface text-slate-grey">
            <Construction className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-sm text-text-secondary">
              Cette zone sera activée dans un ticket ultérieur. La navigation reste visible pour
              montrer la structure complète de l'espace Formateur.
            </p>
            <p className="mt-1 text-xs text-text-muted">Aucune donnée n'est simulée.</p>
          </div>
        </div>
        <Link
          to="/formateur/dashboard"
          className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-primary-cobalt hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Retour au tableau de bord
        </Link>
      </section>
    </div>
  );
}
