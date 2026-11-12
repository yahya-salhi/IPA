export interface StubPageProps {
  title: string;
  description: string;
}

/**
 * Placeholder for a Formateur workflow area that a later ticket builds
 * (ticket 03 ships the shell with stubbed areas, per its acceptance criteria).
 */
export function StubPage({ title, description }: StubPageProps) {
  return (
    <section className="rounded-lg border border-border bg-surface p-8 text-center shadow-sm">
      <h1 className="text-2xl font-semibold tracking-tight text-text-primary">{title}</h1>
      <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-text-secondary">
        {description}
      </p>
      <p className="mt-4 text-xs font-medium text-text-muted">
        Cet espace sera activé dans un ticket ultérieur.
      </p>
    </section>
  );
}
