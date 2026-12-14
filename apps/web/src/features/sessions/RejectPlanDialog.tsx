import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  rejectPlanVersionRequestSchema,
  type SessionTemplateVersionDetail,
} from "@ipa/contracts";
import type { z } from "zod";
import { ApiError } from "../../api/api-client";
import { rejectPlanVersion, sessionTemplateKeys } from "../../api/session-templates";

const rejectFormSchema = rejectPlanVersionRequestSchema.pick({ rejectionReason: true });
type RejectFormInput = z.input<typeof rejectFormSchema>;
type RejectFormOutput = z.output<typeof rejectFormSchema>;

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface RejectPlanDialogProps {
  sessionId: string;
  version: SessionTemplateVersionDetail;
  onClose: () => void;
  onRejected: (rejected: SessionTemplateVersionDetail) => void;
  onStaleReload: () => Promise<void>;
}

/**
 * Irreversible confirmation dialog for `POST .../reject` (mandatory trimmed `rejectionReason`).
 * Allowed even after curriculum supersession to retire open `draft` / `in_review` versions.
 */
export function RejectPlanDialog({
  sessionId,
  version,
  onClose,
  onRejected,
  onStaleReload,
}: RejectPlanDialogProps) {
  const queryClient = useQueryClient();
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const rejectMutation = useMutation({
    mutationFn: (reason: string) =>
      rejectPlanVersion(sessionId, version.id, {
        expectedRevisionId: version.revisionId,
        rejectionReason: reason,
      }),
    onSuccess: async (rejected) => {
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
      ]);
      onRejected(rejected);
      onClose();
    },
  });

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RejectFormInput, unknown, RejectFormOutput>({
    resolver: zodResolver(rejectFormSchema),
    defaultValues: { rejectionReason: "" },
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

  const onSubmit = handleSubmit(async (validated) => {
    try {
      await rejectMutation.mutateAsync(validated.rejectionReason);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === "CONFLICT") {
          await onStaleReload();
        }
        setError("root", { type: "server", message: error.message });
        return;
      }
      setError("root", {
        type: "server",
        message: "Impossible de rejeter cette version du plan. Réessayez.",
      });
    }
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="reject-plan-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-void-indigo/60 p-4"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-border bg-surface p-6 shadow-lg outline-none space-y-4"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border pb-3">
          <div>
            <h2
              id="reject-plan-dialog-title"
              className="text-lg font-semibold tracking-tight text-text-primary"
            >
              Rejeter la version v{version.versionNumber}
            </h2>
            <p className="mt-0.5 text-xs text-text-secondary">
              Cette version passera définitivement en lecture seule (statut « Rejeté »). Vous
              pourrez toujours la cloner ultérieurement.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la fenêtre de rejet"
            className="rounded-md p-1.5 text-text-muted transition-colors hover:bg-surface-secondary hover:text-text-primary focus:ring-2 focus:ring-primary-cobalt outline-none"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {errors.root?.message ? (
          <div
            role="alert"
            className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-xs text-status-red-fg"
          >
            {errors.root.message}
          </div>
        ) : null}

        <form onSubmit={(event) => void onSubmit(event)} className="space-y-4" noValidate>
          <div>
            <label
              htmlFor="reject-plan-reason"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Motif du rejet * (obligatoire, max. 2 000 caractères)
            </label>
            <textarea
              id="reject-plan-reason"
              rows={3}
              maxLength={2000}
              aria-invalid={Boolean(errors.rejectionReason)}
              aria-describedby={errors.rejectionReason ? "reject-plan-reason-error" : undefined}
              placeholder="Ex. : Activités pratiques inadaptées à l'atelier disponible."
              {...register("rejectionReason")}
              className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
            />
            {errors.rejectionReason?.message ? (
              <p id="reject-plan-reason-error" className="mt-1 text-xs text-status-red-fg">
                {errors.rejectionReason.message}
              </p>
            ) : null}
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
              type="submit"
              disabled={isSubmitting || rejectMutation.isPending}
              className="h-9 rounded-md border border-status-red-border bg-surface px-4 text-sm font-medium text-status-red-fg transition-colors hover:bg-status-red-light disabled:cursor-not-allowed disabled:opacity-60"
            >
              {rejectMutation.isPending ? "Rejet…" : "Confirmer le rejet"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
