import { useState } from "react";
import { ChevronDown, ChevronRight, History, Lock } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { SourceExtractionStatus } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { fetchSourceVersionHistory } from "./curriculum-api";
import { curriculumKeys } from "./curriculum-keys";
import { formatFileSize, formatFrenchDateTime, formatShortHash } from "./curriculum-view-model";

const EXTRACTION_STATUS_LABEL: Record<SourceExtractionStatus, string> = {
  pending: "En attente d'extraction",
  extracted: "Extrait",
  flagged: "Extrait avec alertes",
  failed: "Échec d'extraction",
};

interface SourceVersionHistoryPanelProps {
  sourceId: string;
  currentVersionNumber: number;
}

export function SourceVersionHistoryPanel({
  sourceId,
  currentVersionNumber,
}: SourceVersionHistoryPanelProps) {
  const [isOpen, setIsOpen] = useState(false);

  const historyQuery = useQuery({
    queryKey: curriculumKeys.sourceVersions(sourceId),
    queryFn: () => fetchSourceVersionHistory(sourceId),
    enabled: isOpen,
  });

  return (
    <div className="mt-2 border-t border-border-light pt-2">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-primary-cobalt transition-colors hover:underline"
      >
        {isOpen ? (
          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <History className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Historique des versions (v{currentVersionNumber})</span>
      </button>

      {isOpen ? (
        <div
          aria-label="Historique immuable des versions du document source"
          className="mt-2 space-y-2 rounded-md border border-border bg-surface-secondary/40 p-2.5 text-xs"
        >
          {historyQuery.isPending ? (
            <p className="text-text-muted">Chargement de l'historique immuable…</p>
          ) : historyQuery.error ? (
            <div
              role="alert"
              className="rounded border border-status-red-border bg-status-red-light px-2.5 py-2 text-status-red-fg"
            >
              {historyQuery.error instanceof ApiError
                ? historyQuery.error.message
                : "Impossible de charger l'historique des versions de cette source."}
            </div>
          ) : (historyQuery.data?.versions.length ?? 0) === 0 ? (
            <p className="text-text-muted">Aucune version enregistrée.</p>
          ) : (
            <ul className="space-y-1.5">
              {historyQuery.data!.versions.map((ver) => (
                <li key={ver.id} className="rounded border border-border bg-surface p-2 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-mono font-semibold text-text-primary">
                      v{ver.versionNumber}
                    </span>
                    {ver.isCurrent ? (
                      <span className="inline-flex items-center rounded-full border border-primary-cobalt-border bg-primary-cobalt-light px-2 py-0.5 text-[11px] font-medium text-primary-cobalt">
                        Version actuelle
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-secondary px-2 py-0.5 text-[11px] font-medium text-text-muted">
                        <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>Historique immuable</span>
                      </span>
                    )}
                  </div>
                  <p
                    className="truncate font-medium text-text-primary"
                    title={ver.originalFilename ?? undefined}
                  >
                    {ver.originalFilename ?? "Nom d'origine non renseigné (version antérieure)"}
                  </p>
                  <p className="font-mono text-[11px] text-text-muted">
                    {ver.sizeBytes !== null
                      ? formatFileSize(ver.sizeBytes)
                      : "Taille non renseignée"}{" "}
                    · {ver.sha256 ? `SHA-256 ${formatShortHash(ver.sha256)}` : "Empreinte absente"}
                  </p>
                  <p className="text-[11px] text-text-muted">
                    {EXTRACTION_STATUS_LABEL[ver.extractionStatus]} · Déposée le{" "}
                    {formatFrenchDateTime(ver.uploadedAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
