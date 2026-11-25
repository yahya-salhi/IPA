import { useState } from "react";
import { GitCompare, Lock } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type {
  CurriculumVersionSummaryDto,
  DiffChangeKind,
  SourceVersionDiffItem,
  StructuralDiffItem,
} from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { compareCurriculumVersions } from "./curriculum-api";
import { curriculumKeys } from "./curriculum-keys";
import { formatShortHash } from "./curriculum-view-model";

const CHANGE_LABEL: Record<DiffChangeKind, string> = {
  added: "Ajouté",
  removed: "Retiré",
  modified: "Modifié",
  unchanged: "Inchangé",
};

function ChangeBadge({ kind }: { kind: DiffChangeKind }) {
  if (kind === "added") {
    return (
      <span className="inline-flex items-center rounded-full border border-primary-cobalt-border bg-primary-cobalt-light px-2 py-0.5 text-[11px] font-medium text-primary-cobalt">
        {CHANGE_LABEL[kind]}
      </span>
    );
  }
  if (kind === "removed") {
    return (
      <span className="inline-flex items-center rounded-full border border-status-red-border bg-status-red-light px-2 py-0.5 text-[11px] font-medium text-status-red-fg">
        {CHANGE_LABEL[kind]}
      </span>
    );
  }
  if (kind === "modified") {
    return (
      <span className="inline-flex items-center rounded-full border border-status-yellow-border bg-status-yellow-light px-2 py-0.5 text-[11px] font-medium text-status-yellow-fg">
        {CHANGE_LABEL[kind]}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2 py-0.5 text-[11px] font-medium text-text-muted">
      {CHANGE_LABEL[kind]}
    </span>
  );
}

function formatDiffValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (Array.isArray(value)) return value.length === 0 ? "—" : value.join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function DiffSection({
  title,
  items,
  onlyChanges,
}: {
  title: string;
  items: readonly StructuralDiffItem[];
  onlyChanges: boolean;
}) {
  const visible = onlyChanges ? items.filter((item) => item.changeKind !== "unchanged") : items;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-semibold text-text-primary">
          {title} ({visible.length}/{items.length})
        </h4>
      </div>
      {visible.length === 0 ? (
        <p className="rounded border border-border-light bg-surface-secondary/30 px-3 py-2 text-xs text-text-muted">
          {items.length === 0
            ? "Aucun élément dans cette section."
            : "Aucun changement dans cette section."}
        </p>
      ) : (
        <ul className="space-y-2">
          {visible.map((item) => (
            <li
              key={item.key}
              className="rounded-md border border-border bg-surface p-3 text-xs space-y-1.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-text-primary">{item.label}</span>
                <ChangeBadge kind={item.changeKind} />
              </div>
              {item.changedFields.length > 0 ? (
                <div className="grid grid-cols-1 gap-2 rounded border border-border-light bg-surface-secondary/40 p-2 md:grid-cols-2">
                  {item.changedFields.map((field) => (
                    <div
                      key={field.field}
                      className="col-span-full grid grid-cols-1 gap-2 md:grid-cols-2"
                    >
                      <div>
                        <span className="font-mono text-[11px] text-text-muted">
                          Avant ({field.field})
                        </span>
                        <p className="mt-0.5 text-text-secondary">
                          {formatDiffValue(field.before)}
                        </p>
                      </div>
                      <div>
                        <span className="font-mono text-[11px] text-text-muted">
                          Après ({field.field})
                        </span>
                        <p className="mt-0.5 font-medium text-text-primary">
                          {formatDiffValue(field.after)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SourceVersionsDiffSection({
  items,
  onlyChanges,
}: {
  items: readonly SourceVersionDiffItem[];
  onlyChanges: boolean;
}) {
  const visible = onlyChanges ? items.filter((item) => item.changeKind !== "unchanged") : items;

  return (
    <div className="space-y-2">
      <h4 className="text-xs font-semibold text-text-primary">
        Versions des documents sources ({visible.length}/{items.length})
      </h4>
      {visible.length === 0 ? (
        <p className="rounded border border-border-light bg-surface-secondary/30 px-3 py-2 text-xs text-text-muted">
          {items.length === 0
            ? "Aucune source enregistrée sur ces versions."
            : "Aucun changement de document source entre ces deux versions."}
        </p>
      ) : (
        <ul className="space-y-2">
          {visible.map((item) => (
            <li
              key={item.documentId}
              className="rounded-md border border-border bg-surface p-3 text-xs space-y-1.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-semibold text-text-primary">{item.category}</span>
                <ChangeBadge kind={item.changeKind} />
              </div>
              <div className="grid grid-cols-1 gap-2 rounded border border-border-light bg-surface-secondary/40 p-2 md:grid-cols-2">
                <div>
                  <span className="text-[11px] text-text-muted">Version source (A)</span>
                  <p className="mt-0.5 text-text-secondary">
                    {item.fromVersion
                      ? `v${item.fromVersion.versionNumber} · ${item.fromVersion.originalFilename ?? "—"} (${item.fromVersion.sha256 ? formatShortHash(item.fromVersion.sha256) : "—"})`
                      : "Absente"}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-text-muted">Version cible (B)</span>
                  <p className="mt-0.5 font-medium text-text-primary">
                    {item.toVersion
                      ? `v${item.toVersion.versionNumber} · ${item.toVersion.originalFilename ?? "—"} (${item.toVersion.sha256 ? formatShortHash(item.toVersion.sha256) : "—"})`
                      : "Absente"}
                  </p>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface VersionDiffViewProps {
  subjectId: string;
  versions: readonly CurriculumVersionSummaryDto[];
}

export function VersionDiffView({ subjectId, versions }: VersionDiffViewProps) {
  const sortedNewestFirst = [...versions].sort((a, b) => b.versionNumber - a.versionNumber);
  const defaultToId = sortedNewestFirst[0]?.id ?? "";
  const defaultFromId = sortedNewestFirst[1]?.id ?? "";

  const [selectedFromId, setSelectedFromId] = useState<string>(defaultFromId);
  const [selectedToId, setSelectedToId] = useState<string>(defaultToId);
  const [onlyChanges, setOnlyChanges] = useState<boolean>(false);

  const fromVersionId = versions.some((v) => v.id === selectedFromId)
    ? selectedFromId
    : defaultFromId;
  const toVersionId = versions.some((v) => v.id === selectedToId) ? selectedToId : defaultToId;

  const canCompare = fromVersionId !== "" && toVersionId !== "" && fromVersionId !== toVersionId;

  const compareQuery = useQuery({
    queryKey: curriculumKeys.compare(subjectId, fromVersionId, toVersionId),
    queryFn: () => compareCurriculumVersions(subjectId, fromVersionId, toVersionId),
    enabled: canCompare,
  });

  if (versions.length < 2) {
    return (
      <section
        aria-label="Comparaison côte à côte des versions"
        className="rounded-lg border border-border bg-surface p-6 text-sm text-text-secondary shadow-xs"
      >
        Au moins deux versions de curriculum sont nécessaires pour afficher une comparaison côte à
        côte.
      </section>
    );
  }

  return (
    <section
      aria-label="Comparaison côte à côte des versions"
      className="rounded-lg border border-border bg-surface p-5 shadow-xs space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div>
          <div className="flex items-center gap-2">
            <GitCompare className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
            <h2 className="text-lg font-semibold tracking-tight text-text-primary">
              Comparaison côte à côte (lecture seule)
            </h2>
          </div>
          <p className="mt-1 text-xs text-text-secondary">
            Compare les durées officielles, modules, séquences, séances, compétences, critères
            d'évaluation et versions de documents sources sans modifier aucune version historique.
          </p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
          <Lock className="h-3 w-3" aria-hidden="true" />
          <span>Lecture seule</span>
        </span>
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <div>
          <label
            htmlFor="compare-from-version"
            className="mb-1 block text-xs font-medium text-text-primary"
          >
            Version de référence (A)
          </label>
          <select
            id="compare-from-version"
            value={fromVersionId}
            onChange={(event) => setSelectedFromId(event.target.value)}
            className="h-9 rounded-md border border-border bg-surface px-3 text-xs text-text-primary outline-none focus:ring-2 focus:ring-primary-cobalt"
          >
            {sortedNewestFirst.map((ver) => (
              <option key={ver.id} value={ver.id}>
                v{ver.versionNumber} ·{" "}
                {ver.status === "approved"
                  ? "Approuvée"
                  : ver.status === "superseded"
                    ? "Remplacée"
                    : "Brouillon"}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="compare-to-version"
            className="mb-1 block text-xs font-medium text-text-primary"
          >
            Version comparée (B)
          </label>
          <select
            id="compare-to-version"
            value={toVersionId}
            onChange={(event) => setSelectedToId(event.target.value)}
            className="h-9 rounded-md border border-border bg-surface px-3 text-xs text-text-primary outline-none focus:ring-2 focus:ring-primary-cobalt"
          >
            {sortedNewestFirst.map((ver) => (
              <option key={ver.id} value={ver.id}>
                v{ver.versionNumber} ·{" "}
                {ver.status === "approved"
                  ? "Approuvée"
                  : ver.status === "superseded"
                    ? "Remplacée"
                    : "Brouillon"}
              </option>
            ))}
          </select>
        </div>

        <label className="ml-auto flex cursor-pointer items-center gap-2 text-xs text-text-secondary">
          <input
            type="checkbox"
            checked={onlyChanges}
            onChange={(event) => setOnlyChanges(event.target.checked)}
            className="h-3.5 w-3.5 rounded border-border text-primary-cobalt focus:ring-primary-cobalt"
          />
          <span>Masquer les éléments inchangés</span>
        </label>
      </div>

      {!canCompare ? (
        <p className="rounded-md border border-status-yellow-border bg-status-yellow-light px-3 py-2 text-xs text-status-yellow-fg">
          Sélectionnez deux versions distinctes pour lancer la comparaison.
        </p>
      ) : compareQuery.isPending ? (
        <p className="text-sm text-text-secondary">Calcul de la comparaison structurelle…</p>
      ) : compareQuery.error ? (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-4 py-3 text-xs text-status-red-fg"
        >
          {compareQuery.error instanceof ApiError
            ? compareQuery.error.message
            : "Impossible de comparer ces deux versions."}
        </div>
      ) : compareQuery.data ? (
        <div className="space-y-5">
          {/* Summary counts */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-md border border-border bg-surface-secondary/40 p-3 text-xs">
              <p className="text-text-muted">Ajoutés</p>
              <p className="mt-1 text-lg font-semibold text-primary-cobalt tabular-nums">
                {compareQuery.data.diff.summary.addedCount}
              </p>
            </div>
            <div className="rounded-md border border-border bg-surface-secondary/40 p-3 text-xs">
              <p className="text-text-muted">Retirés</p>
              <p className="mt-1 text-lg font-semibold text-status-red-fg tabular-nums">
                {compareQuery.data.diff.summary.removedCount}
              </p>
            </div>
            <div className="rounded-md border border-border bg-surface-secondary/40 p-3 text-xs">
              <p className="text-text-muted">Modifiés</p>
              <p className="mt-1 text-lg font-semibold text-status-yellow-fg tabular-nums">
                {compareQuery.data.diff.summary.modifiedCount}
              </p>
            </div>
            <div className="rounded-md border border-border bg-surface-secondary/40 p-3 text-xs">
              <p className="text-text-muted">Inchangés</p>
              <p className="mt-1 text-lg font-semibold text-text-primary tabular-nums">
                {compareQuery.data.diff.summary.unchangedCount}
              </p>
            </div>
          </div>

          {/* Official total hours */}
          <div className="rounded-md border border-border bg-surface-secondary/30 p-3 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-text-primary">Durée totale officielle</span>
              <ChangeBadge kind={compareQuery.data.diff.officialTotalHours.changeKind} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="text-[11px] text-text-muted">
                  v{compareQuery.data.fromVersion.versionNumber}
                </span>
                <p className="font-mono text-text-secondary">
                  {compareQuery.data.diff.officialTotalHours.before !== null
                    ? `${compareQuery.data.diff.officialTotalHours.before} h`
                    : "Non précisée"}
                </p>
              </div>
              <div>
                <span className="text-[11px] text-text-muted">
                  v{compareQuery.data.toVersion.versionNumber}
                </span>
                <p className="font-mono font-semibold text-text-primary">
                  {compareQuery.data.diff.officialTotalHours.after !== null
                    ? `${compareQuery.data.diff.officialTotalHours.after} h`
                    : "Non précisée"}
                </p>
              </div>
            </div>
          </div>

          <DiffSection
            title="Modules"
            items={compareQuery.data.diff.modules}
            onlyChanges={onlyChanges}
          />
          <DiffSection
            title="Séquences"
            items={compareQuery.data.diff.sequences}
            onlyChanges={onlyChanges}
          />
          <DiffSection
            title="Séances"
            items={compareQuery.data.diff.seances}
            onlyChanges={onlyChanges}
          />
          <DiffSection
            title="Compétences"
            items={compareQuery.data.diff.competencies}
            onlyChanges={onlyChanges}
          />
          <DiffSection
            title="Critères d'évaluation"
            items={compareQuery.data.diff.evaluationCriteria}
            onlyChanges={onlyChanges}
          />
          <SourceVersionsDiffSection
            items={compareQuery.data.diff.sourceVersions}
            onlyChanges={onlyChanges}
          />
        </div>
      ) : null}
    </section>
  );
}
