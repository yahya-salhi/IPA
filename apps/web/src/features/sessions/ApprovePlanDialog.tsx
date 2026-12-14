import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, X } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  LayerBAcknowledgeableWarningCode,
  SessionTemplateVersionDetail,
} from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { approvePlanVersion, sessionTemplateKeys } from "../../api/session-templates";
import { groupRequiredWarningAcknowledgements } from "./plan-view-model";

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ApprovePlanDialogProps {
  sessionId: string;
  version: SessionTemplateVersionDetail;
  currentApprovedVersionId: string | null;
  onClose: () => void;
  onApproved: (approved: SessionTemplateVersionDetail) => void;
  onStaleReload: () => Promise<void>;
}

/**
 * Confirmation & Tier 3 acknowledgement dialog for `POST .../approve` (ADR-07 D1, ADR-10 §2.6).
 * - Derives required warning groups strictly from live Layer B `validationReport`.
 * - Every checkbox starts UNCHECKED by default (never pre-checked, never includes Layer A codes).
 * - On `409 CONFLICT` (stale revision or report), NEVER silently retries — reloads latest version
 *   and Layer B report and requires fresh Formateur review.
 */
export function ApprovePlanDialog({
  sessionId,
  version,
  currentApprovedVersionId,
  onClose,
  onApproved,
  onStaleReload,
}: ApprovePlanDialogProps) {
  const queryClient = useQueryClient();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [checkedCodes, setCheckedCodes] = useState<ReadonlySet<LayerBAcknowledgeableWarningCode>>(
    () => new Set(),
  );
  const [approvalNote, setApprovalNote] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorDetails, setErrorDetails] = useState<string[]>([]);
  const [staleConflictNotice, setStaleConflictNotice] = useState<string | null>(null);

  const requiredGroups = groupRequiredWarningAcknowledgements(version.validationReport);
  const allRequiredChecked = requiredGroups.every((group) => checkedCodes.has(group.code));
  const isBlocked = !version.validationReport.canApprove || version.validationReport.blockingCount > 0;
  const willSupersede =
    currentApprovedVersionId !== null && currentApprovedVersionId !== version.id;

  const approveMutation = useMutation({
    mutationFn: () => {
      const trimmedNote = approvalNote.trim();
      return approvePlanVersion(sessionId, version.id, {
        expectedRevisionId: version.revisionId,
        acknowledgedWarningCodes: Array.from(checkedCodes).sort(),
        ...(trimmedNote.length > 0 ? { approvalNote: trimmedNote } : {}),
      });
    },
    onSuccess: async (approved) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.all }),
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.detail(sessionId) }),
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.versions(sessionId) }),
        queryClient.invalidateQueries({
          queryKey: sessionTemplateKeys.version(sessionId, version.id),
        }),
        queryClient.invalidateQueries({
          queryKey: sessionTemplateKeys.versionHistory(sessionId, version.id),
        }),
        currentApprovedVersionId && currentApprovedVersionId !== version.id
          ? queryClient.invalidateQueries({
              queryKey: sessionTemplateKeys.version(sessionId, currentApprovedVersionId),
            })
          : Promise.resolve(),
      ]);
      onApproved(approved);
      onClose();
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.code === "CONFLICT") {
        // ADR-10 §2.6: Never silently retry against a newer revisionId; reload & require fresh review.
        setCheckedCodes(new Set());
        setErrorMessage(null);
        setErrorDetails([]);
        setStaleConflictNotice(
          `${error.message} La version et son rapport de validation ont été rechargés — vérifiez à nouveau avant de confirmer.`,
        );
        await onStaleReload();
        return;
      }
      if (error instanceof ApiError && error.status === 422) {
        setStaleConflictNotice(null);
        setErrorMessage(error.message);
        setErrorDetails(error.details.map((d) => d.message));
        await onStaleReload();
        return;
      }
      setStaleConflictNotice(null);
      setErrorDetails([]);
      setErrorMessage(
        error instanceof ApiError
          ? error.message
          : "Impossible d'approuver cette version du plan pédagogique.",
      );
    },
  });

  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const container = dialogRef.current;
    const firstFocusable = container?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
    (firstFocusable ?? container)?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === "Tab" && container) {
        const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      previouslyFocused?.focus();
    };
  }, [onClose]);

  function toggleCode(code: LayerBAcknowledgeableWarningCode) {
    setCheckedCodes((prev) => {
      const next = new Set(prev);
      if (next.has(code)) {
        next.delete(code);
      } else {
        next.add(code);
      }
      return next;
    });
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="approve-plan-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-void-indigo/60 p-4"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-lg border border-border bg-surface p-6 shadow-lg outline-none space-y-5"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border pb-3">
          <div>
            <h2
              id="approve-plan-dialog-title"
              className="text-lg font-semibold tracking-tight text-text-primary"
            >
              Approuver le plan pédagogique (v{version.versionNumber})
            </h2>
            <p className="mt-0.5 text-xs text-text-secondary">
              Une fois approuvé, ce plan devient immuable et constitue votre référence pédagogique
              validée pour cette séance.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la fenêtre d'approbation"
            className="rounded-md p-1.5 text-text-muted transition-colors hover:bg-surface-secondary hover:text-text-primary focus:ring-2 focus:ring-primary-cobalt outline-none"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {willSupersede ? (
          <div
            role="status"
            className="rounded-md border border-status-yellow-border bg-status-yellow-light/60 px-3 py-2 text-xs text-status-yellow-fg"
          >
            L&apos;approbation de v{version.versionNumber} remplacera la version actuellement
            approuvée, qui restera conservée dans l&apos;historique en lecture seule.
          </div>
        ) : null}

        {staleConflictNotice ? (
          <div
            role="alert"
            className="rounded-md border border-status-yellow-border bg-status-yellow-light px-3 py-2 text-xs text-status-yellow-fg"
          >
            {staleConflictNotice}
          </div>
        ) : null}

        {errorMessage ? (
          <div
            role="alert"
            className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-xs text-status-red-fg space-y-1"
          >
            <p className="font-medium">{errorMessage}</p>
            {errorDetails.length > 0 ? (
              <ul className="list-disc pl-4 space-y-0.5">
                {errorDetails.map((detail, idx) => (
                  <li key={`${idx}-${detail}`}>{detail}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {isBlocked ? (
          <div
            role="alert"
            className="rounded-md border border-status-red-border bg-status-red-light p-3 text-xs text-status-red-fg"
          >
            Ce plan comporte encore {version.validationReport.blockingCount} erreur(s) bloquante(s)
            de niveau 2 et ne peut pas être approuvé.
          </div>
        ) : requiredGroups.length === 0 ? (
          <div className="flex items-start gap-2.5 rounded-md border border-border bg-surface-secondary/40 p-3 text-xs text-text-secondary">
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-primary-cobalt"
              aria-hidden="true"
            />
            <p>
              Aucun avertissement de validation (Niveau 3) ne nécessite de confirmation explicite
              pour cette révision.
            </p>
          </div>
        ) : (
          <fieldset className="space-y-3">
            <legend className="text-xs font-semibold text-text-primary">
              Confirmations explicites requises ({requiredGroups.length} code(s) d&apos;avertissement
              de validation)
            </legend>
            <p className="text-xs text-text-secondary">
              Cochez chaque avertissement après vérification. Toutes les cases sont décochées par
              défaut et enregistrées dans le journal d&apos;audit.
            </p>

            <ul className="space-y-2.5">
              {requiredGroups.map((group) => {
                const checkboxId = `ack-warning-${group.code}`;
                const checked = checkedCodes.has(group.code);
                return (
                  <li
                    key={group.code}
                    className="rounded-md border border-status-yellow-border bg-status-yellow-light/35 p-3 text-xs space-y-1.5"
                  >
                    <label
                      htmlFor={checkboxId}
                      className="flex items-start gap-2.5 cursor-pointer"
                    >
                      <input
                        id={checkboxId}
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCode(group.code)}
                        className="mt-0.5 h-4 w-4 rounded border-border text-primary-cobalt focus:ring-2 focus:ring-primary-cobalt"
                      />
                      <span className="space-y-1">
                        <span className="flex flex-wrap items-center gap-1.5 font-semibold text-text-primary">
                          <AlertTriangle
                            className="h-3.5 w-3.5 text-status-yellow-fg"
                            aria-hidden="true"
                          />
                          <span>{group.label}</span>
                          <span className="font-mono text-[11px] font-normal text-text-muted">
                            ({group.code})
                          </span>
                        </span>
                        <ul className="list-disc pl-4 text-text-secondary space-y-0.5">
                          {group.findings.map((finding, idx) => (
                            <li key={`${finding.fieldPath}-${idx}`}>
                              <span className="font-mono text-[11px] text-text-muted">
                                [{finding.fieldPath}]
                              </span>{" "}
                              {finding.message}
                            </li>
                          ))}
                        </ul>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        )}

        <div>
          <label
            htmlFor="approve-plan-note"
            className="mb-1 block text-xs font-medium text-text-primary"
          >
            Note d&apos;approbation (optionnelle, max. 2 000 caractères)
          </label>
          <textarea
            id="approve-plan-note"
            rows={3}
            maxLength={2000}
            value={approvalNote}
            onChange={(event) => setApprovalNote(event.target.value)}
            placeholder="Ex. : Validé après vérification des équipements de l'atelier B."
            className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
          />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-md border border-border bg-surface px-4 text-sm font-medium text-text-primary transition-colors hover:bg-surface-secondary"
          >
            Annuler
          </button>
          <button
            type="button"
            disabled={isBlocked || !allRequiredChecked || approveMutation.isPending}
            onClick={() => approveMutation.mutate()}
            className="h-9 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-primary-cobalt-fg shadow-xs transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {approveMutation.isPending ? "Approbation…" : "Valider le plan"}
          </button>
        </div>
      </div>
    </div>
  );
}
