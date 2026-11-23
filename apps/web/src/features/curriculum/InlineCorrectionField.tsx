import { useState } from "react";
import { Check, Pencil, X } from "lucide-react";

interface InlineCorrectionFieldProps {
  id: string;
  label: string;
  fieldPath: string;
  value: string | number;
  type: "text" | "number";
  unit?: string;
  disabled: boolean;
  isSaving: boolean;
  onSave: (fieldPath: string, value: string | number) => Promise<void>;
}

export function InlineCorrectionField({
  id,
  label,
  fieldPath,
  value,
  type,
  unit,
  disabled,
  isSaving,
  onSave,
}: InlineCorrectionFieldProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));
  const [localError, setLocalError] = useState<string | null>(null);

  function startEditing() {
    setDraft(String(value));
    setLocalError(null);
    setEditing(true);
  }

  async function handleConfirm() {
    setLocalError(null);
    if (type === "number") {
      const parsed = Number(draft);
      if (!Number.isFinite(parsed) || parsed < 0) {
        setLocalError("Saisissez un nombre valide positif ou nul.");
        return;
      }
      await onSave(fieldPath, parsed);
      setEditing(false);
      return;
    }

    const trimmed = draft.trim();
    if (!trimmed) {
      setLocalError("La valeur ne peut pas être vide.");
      return;
    }
    await onSave(fieldPath, trimmed);
    setEditing(false);
  }

  if (!editing) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <span className="text-xs font-medium text-text-muted">{label} : </span>
          <span className="text-sm font-medium text-text-primary">
            {value}
            {unit ? ` ${unit}` : ""}
          </span>
        </div>
        {!disabled ? (
          <button
            type="button"
            onClick={startEditing}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-secondary hover:text-text-primary"
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
            <span>Corriger {label.toLowerCase()}</span>
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-1.5 rounded-md border border-border bg-surface-secondary/50 p-2.5">
      <label htmlFor={id} className="block text-xs font-medium text-text-primary">
        Corriger : {label}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={id}
          type={type}
          step={type === "number" ? "any" : undefined}
          min={type === "number" ? 0 : undefined}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          className="h-8 min-w-0 flex-1 rounded-md border border-border bg-surface px-2.5 text-xs text-text-primary outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
        />
        <button
          type="button"
          disabled={isSaving}
          onClick={() => {
            void handleConfirm();
          }}
          className="inline-flex h-8 items-center gap-1 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-white shadow-2xs transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Enregistrer</span>
        </button>
        <button
          type="button"
          disabled={isSaving}
          onClick={() => setEditing(false)}
          className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-text-secondary hover:bg-surface-secondary"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Annuler</span>
        </button>
      </div>
      {localError ? <p className="text-xs text-status-red-fg">{localError}</p> : null}
    </div>
  );
}
