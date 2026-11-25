import { useRef, useState } from "react";
import { ArrowRight, BookOpen, FileSpreadsheet, FileText, FileUp, RefreshCw } from "lucide-react";
import type { CurriculumVersionSummaryDto, SourceCategory, SourceDocument } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import {
  formatFileSize,
  formatFrenchDateTime,
  formatShortHash,
  SOURCE_CATEGORY_META,
} from "./curriculum-view-model";
import { SourceVersionHistoryPanel } from "./SourceVersionHistoryPanel";

interface SourceUploadStepProps {
  sources: readonly SourceDocument[];
  versions: readonly CurriculumVersionSummaryDto[];
  isUploading: boolean;
  uploadingCategory: SourceCategory | null;
  uploadError: unknown;
  onUpload: (input: { file: File; category: SourceCategory; existingSourceId?: string }) => void;
  onProceedToExtract: () => void;
}

function CategoryIcon({ category }: { category: SourceCategory }) {
  if (category === "pdm") {
    return <FileText className="h-4 w-4" aria-hidden="true" />;
  }
  if (category === "guide_pedagogique") {
    return <BookOpen className="h-4 w-4" aria-hidden="true" />;
  }
  return <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />;
}

export function SourceUploadStep({
  sources,
  versions,
  isUploading,
  uploadingCategory,
  uploadError,
  onUpload,
  onProceedToExtract,
}: SourceUploadStepProps) {
  const [selectedError, setSelectedError] = useState<string | null>(null);
  const inputRefs = useRef<Partial<Record<SourceCategory, HTMLInputElement | null>>>({});

  const docsByCategory = new Map<SourceCategory, SourceDocument[]>();
  for (const doc of sources) {
    const existing = docsByCategory.get(doc.category) ?? [];
    existing.push(doc);
    docsByCategory.set(doc.category, existing);
  }
  const hasDraft = versions.some((version) => version.status === "draft");
  const errorMessage =
    uploadError instanceof ApiError
      ? uploadError.message
      : uploadError
        ? "Le téléversement a échoué. Vérifiez le format du fichier puis réessayez."
        : selectedError;

  function handleFileChange(
    category: SourceCategory,
    existingSourceId: string | undefined,
    file?: File,
  ) {
    setSelectedError(null);
    if (!file) return;
    if (file.size === 0) {
      setSelectedError("Le fichier sélectionné est vide.");
      return;
    }
    onUpload({ file, category, existingSourceId });
  }

  return (
    <section
      aria-label="Étape 1 : Dépôt des documents sources officiels"
      className="rounded-lg border border-border bg-surface p-6 shadow-xs space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-text-primary">
            1. Dépôt des documents sources officiels
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            Formats acceptés : PDF, DOCX et XLSX. Les originaux sont hachés (SHA-256), versionnés et
            stockés hors de la racine web publique.
          </p>
        </div>
        <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
          {docsByCategory.size}/3 catégories déposées
        </span>
      </div>

      {hasDraft ? (
        <div className="rounded-md border border-border bg-surface-secondary px-3 py-2 text-xs text-text-secondary">
          Un téléversement ou remplacement de source rend les brouillons existants obsolètes afin
          d'exiger une nouvelle analyse d'extraction cohérente.
        </div>
      ) : null}

      {errorMessage ? (
        <p
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-sm text-status-red-fg"
        >
          {errorMessage}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {SOURCE_CATEGORY_META.map((meta) => {
          const categoryDocs = docsByCategory.get(meta.category) ?? [];
          const existing = categoryDocs[0];
          const extraDocs = categoryDocs.slice(1);
          const isCurrentUploading = isUploading && uploadingCategory === meta.category;
          const inputId = `source-file-${meta.category}`;

          return (
            <article
              key={meta.category}
              className="flex flex-col justify-between rounded-lg border border-border bg-surface p-4 shadow-2xs"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex h-9 w-9 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
                    <CategoryIcon category={meta.category} />
                  </span>
                  <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
                    {existing
                      ? categoryDocs.length > 1
                        ? `${categoryDocs.length} documents · v${existing.versionNumber}`
                        : `Déposé · v${existing.versionNumber}`
                      : "Requis"}
                  </span>
                </div>

                <h3 className="mt-3 text-sm font-semibold text-text-primary">{meta.label}</h3>
                <p className="mt-1 text-xs leading-relaxed text-text-secondary">
                  {meta.description}
                </p>

                {existing ? (
                  <div className="mt-3 space-y-2">
                    <dl className="space-y-1 rounded-md border border-border bg-surface-secondary/50 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-text-muted">Fichier</dt>
                        <dd
                          className="truncate font-medium text-text-primary"
                          title={existing.originalFilename}
                        >
                          {existing.originalFilename}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-text-muted">Version</dt>
                        <dd className="text-text-secondary">
                          v{existing.versionNumber} (historique conservé)
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-text-muted">Taille · SHA-256</dt>
                        <dd className="font-mono text-text-secondary">
                          {formatFileSize(existing.sizeBytes)} · {formatShortHash(existing.sha256)}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-text-muted">Déposé le</dt>
                        <dd className="text-text-muted">
                          {formatFrenchDateTime(existing.uploadedAt)}
                        </dd>
                      </div>
                    </dl>
                    <SourceVersionHistoryPanel
                      sourceId={existing.id}
                      currentVersionNumber={existing.versionNumber}
                    />
                    {extraDocs.length > 0 ? (
                      <ul className="space-y-1 text-xs text-text-secondary">
                        {extraDocs.map((doc) => (
                          <li
                            key={doc.id}
                            className="flex items-center justify-between gap-2 rounded border border-border-light bg-surface-secondary/30 px-2.5 py-1.5"
                          >
                            <span className="truncate font-medium text-text-primary">
                              {doc.originalFilename}
                            </span>
                            <span className="shrink-0 font-mono text-text-muted">
                              v{doc.versionNumber}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : (
                  <p className="mt-3 rounded-md border border-dashed border-border bg-surface-secondary/30 p-3 text-xs text-text-muted">
                    Aucun document déposé dans cette catégorie.
                  </p>
                )}
              </div>

              <div className="mt-4">
                <label htmlFor={inputId} className="sr-only">
                  {existing
                    ? `Remplacer le document pour ${meta.label}`
                    : `Sélectionner un document pour ${meta.label}`}
                </label>
                <input
                  id={inputId}
                  ref={(node) => {
                    inputRefs.current[meta.category] = node;
                  }}
                  type="file"
                  accept=".pdf,.docx,.xlsx"
                  className="sr-only"
                  disabled={isUploading}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    handleFileChange(meta.category, existing?.id, file);
                    event.target.value = "";
                  }}
                />
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={() => inputRefs.current[meta.category]?.click()}
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {existing ? (
                    <RefreshCw className="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
                  ) : (
                    <FileUp className="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
                  )}
                  <span>
                    {isCurrentUploading
                      ? "Envoi en cours…"
                      : existing
                        ? `Remplacer (${meta.shortLabel})`
                        : `Téléverser (${meta.shortLabel})`}
                  </span>
                </button>
              </div>
            </article>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <p className="text-xs text-text-muted">
          {sources.length === 0
            ? "Déposez au moins un document officiel pour lancer l'analyse."
            : `${sources.length} document(s) officiel(s) prêt(s) pour l'extraction synchrone.`}
        </p>
        <button
          type="button"
          disabled={sources.length === 0 || isUploading}
          onClick={onProceedToExtract}
          className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          <span>Passer à l'analyse</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
