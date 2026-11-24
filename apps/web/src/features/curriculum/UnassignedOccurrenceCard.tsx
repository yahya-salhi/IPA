import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import type { ModuleOccurrence, SourceDocument } from "@ipa/contracts";
import { OCCURRENCE_KIND_LABELS } from "./curriculum-view-model";
import { ProvenanceBadges, ReconciliationStatusBadge } from "./ProvenanceBadge";

interface UnassignedOccurrenceCardProps {
  occurrence: ModuleOccurrence;
  occurrenceIndex: number;
  sourcesById: ReadonlyMap<string, SourceDocument>;
  isReadOnly: boolean;
  isBusy: boolean;
  onAssignModuleNumber: (fieldPath: string, value: string) => Promise<void>;
}

export function UnassignedOccurrenceCard({
  occurrence,
  occurrenceIndex,
  sourcesById,
  isReadOnly,
  isBusy,
  onAssignModuleNumber,
}: UnassignedOccurrenceCardProps) {
  const [moduleNumberInput, setModuleNumberInput] = useState(occurrence.assignedModuleNumber ?? "");
  const [localError, setLocalError] = useState<string | null>(null);
  const fieldPath = `unassignedOccurrences[${occurrenceIndex}].assignedModuleNumber`;

  async function handleAssign() {
    const trimmed = moduleNumberInput.trim();
    if (!trimmed) {
      setLocalError("Saisissez un numéro de module officiel (ex. 01, 15, M01).");
      return;
    }
    setLocalError(null);
    await onAssignModuleNumber(fieldPath, trimmed);
  }

  return (
    <section
      aria-label="Élément extrait sans numéro de module identifié"
      className="rounded-md border border-status-red-border bg-status-red-light/40 p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-status-red-border/40 pb-2.5">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-status-red-fg shrink-0" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-text-primary">
            Occurrence non rattachée #{occurrenceIndex + 1}
          </h3>
        </div>
        <ReconciliationStatusBadge status="unidentified_number" />
      </div>

      <div className="space-y-1.5 text-xs">
        <p className="text-text-secondary">
          Type de section :{" "}
          <strong className="text-text-primary">{OCCURRENCE_KIND_LABELS[occurrence.kind]}</strong>
        </p>
        <p className="text-text-secondary">
          Numéro dans la source officielle :{" "}
          <span className="font-mono text-status-red-fg">Absent / illisible</span>
        </p>
        {occurrence.rawTitle ? (
          <p className="text-text-secondary">
            Intitulé extrait : <strong className="text-text-primary">{occurrence.rawTitle}</strong>
          </p>
        ) : null}
        {occurrence.plannedHours !== undefined ? (
          <p className="text-text-secondary">
            Durée extraite :{" "}
            <strong className="text-text-primary">{occurrence.plannedHours} h</strong>
          </p>
        ) : null}
        {occurrence.ambiguityReason ? (
          <p className="text-status-red-fg">{occurrence.ambiguityReason}</p>
        ) : null}
        <div className="pt-1">
          <ProvenanceBadges references={[occurrence.reference]} sourcesById={sourcesById} />
        </div>
      </div>

      <div className="rounded-md border border-border bg-surface p-3 space-y-2">
        <label
          htmlFor={`assign-unassigned-${occurrenceIndex}`}
          className="block text-xs font-medium text-text-primary"
        >
          Attribuer un numéro de module (correction documentée du Formateur)
        </label>
        <p className="text-xs text-text-muted">
          Cette correction est journalisée séparément : la preuve officielle d'origine reste intacte
          (numéro source absent).
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id={`assign-unassigned-${occurrenceIndex}`}
            type="text"
            disabled={isReadOnly || isBusy}
            placeholder="Ex. : 04 ou M04"
            value={moduleNumberInput}
            onChange={(event) => setModuleNumberInput(event.target.value)}
            className="h-9 flex-1 rounded-md border border-border bg-surface px-3 text-xs text-text-primary placeholder:text-text-muted outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt disabled:bg-surface-secondary"
          />
          <button
            type="button"
            disabled={isReadOnly || isBusy}
            onClick={() => {
              void handleAssign();
            }}
            className="h-9 shrink-0 rounded-md bg-primary-cobalt px-3.5 text-xs font-medium text-white shadow-xs transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            Enregistrer l'attribution
          </button>
        </div>
        {occurrence.assignedModuleNumber ? (
          <p className="text-xs text-synthesis-purple-dark">
            Numéro attribué par le Formateur :{" "}
            <strong className="font-mono">{occurrence.assignedModuleNumber}</strong> (source
            officielle conservée intacte).
          </p>
        ) : null}
        {localError ? <p className="text-xs text-status-red-fg">{localError}</p> : null}
      </div>
    </section>
  );
}
