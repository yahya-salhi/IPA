import { useEffect, useRef } from "react";
import { Lock, X } from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  SESSION_DELIVERY_TYPES,
  createSessionTemplateRequestSchema,
  type SessionTemplateSummary,
  type UpdateSessionTemplateRequest,
} from "@ipa/contracts";
import type { z } from "zod";
import { ApiError } from "../../api/api-client";
import { sessionTemplateKeys, updateSessionTemplate } from "../../api/session-templates";
import { DELIVERY_TYPE_LABELS } from "./plan-view-model";

/**
 * Derived directly from `@ipa/contracts` (`createSessionTemplateRequestSchema`) so field bounds
 * and French validation copy remain single-sourced across API and frontend (`03-code-standards.md` §4).
 */
const editSessionTemplateFormSchema = createSessionTemplateRequestSchema.pick({
  code: true,
  title: true,
  description: true,
  plannedMinutes: true,
  deliveryType: true,
});

type EditFormInput = z.input<typeof editSessionTemplateFormSchema>;
type EditFormOutput = z.output<typeof editSessionTemplateFormSchema>;

const EDIT_FIELDS = ["code", "title", "description", "plannedMinutes", "deliveryType"] as const;
type EditFieldName = (typeof EDIT_FIELDS)[number];

function isEditFieldName(value: string): value is EditFieldName {
  return EDIT_FIELDS.some((field) => field === value);
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const inputClasses =
  "h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted outline-none transition-shadow focus:border-transparent focus:ring-2 focus:ring-primary-cobalt disabled:cursor-not-allowed disabled:bg-surface-secondary disabled:text-text-muted";
const errorTextClasses = "mt-1 text-xs text-status-red-fg";

interface EditSessionTemplateDialogProps {
  template: SessionTemplateSummary;
  onClose: () => void;
  onUpdated?: (template: SessionTemplateSummary) => void;
}

/**
 * Shared compact metadata modal used from both Séance Planner (5A) and Pedagogical Plan Studio (5B).
 * Mounted conditionally by parent while open so background refetches never discard unsaved edits.
 * Submits strictly the editable subset to `PATCH /api/session-templates/:sessionId`; immutable
 * pinning fields (`subjectId`, `curriculumVersionId`, `sequenceId`, `sourceSeanceId`) are displayed
 * read-only and never sent in the request payload.
 */
export function EditSessionTemplateDialog({
  template,
  onClose,
  onUpdated,
}: EditSessionTemplateDialogProps) {
  const queryClient = useQueryClient();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const isSuperseded = template.curriculumVersionStatus === "superseded";

  // RHF consumes `defaultValues` strictly on initial mount; parent keys dialog by `template.id`.
  const initialValues: EditFormInput = {
    code: template.code,
    title: template.title,
    description: template.description ?? "",
    plannedMinutes: template.plannedMinutes,
    deliveryType: template.deliveryType,
  };

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: UpdateSessionTemplateRequest }) =>
      updateSessionTemplate(id, payload),
    onSuccess: async (updated) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.all }),
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.detail(updated.id) }),
      ]);
      onUpdated?.(updated);
      onClose();
    },
  });

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<EditFormInput, unknown, EditFormOutput>({
    resolver: zodResolver(editSessionTemplateFormSchema),
    defaultValues: initialValues,
  });

  // Accessible modal focus management: initial focus, Tab trap, Escape close, restore focus on unmount.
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
    if (isSuperseded) {
      return;
    }

    const patch: UpdateSessionTemplateRequest = {};
    if (validated.code !== template.code) patch.code = validated.code;
    if (validated.title !== template.title) patch.title = validated.title;
    if (validated.description !== template.description) patch.description = validated.description;
    if (validated.plannedMinutes !== template.plannedMinutes) {
      patch.plannedMinutes = validated.plannedMinutes;
    }
    if (validated.deliveryType !== template.deliveryType) {
      patch.deliveryType = validated.deliveryType;
    }

    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }

    try {
      await updateMutation.mutateAsync({ id: template.id, payload: patch });
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === "VALIDATION_FAILED" && error.details.length > 0) {
          let mappedAny = false;
          for (const detail of error.details) {
            if (isEditFieldName(detail.field)) {
              setError(detail.field, { type: "server", message: detail.message });
              mappedAny = true;
            }
          }
          if (!mappedAny) {
            setError("root", { type: "server", message: error.message });
          }
          return;
        }
        if (error.code === "CONFLICT") {
          setError("code", { type: "server", message: error.message });
          setError("root", { type: "server", message: error.message });
          return;
        }
        setError("root", { type: "server", message: error.message });
        return;
      }
      setError("root", {
        type: "server",
        message: "Impossible de mettre à jour ce modèle de séance. Réessayez.",
      });
    }
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-session-template-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-void-indigo/60 p-4"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-border bg-surface p-6 shadow-lg outline-none space-y-5"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border pb-3">
          <div>
            <h2
              id="edit-session-template-title"
              className="text-lg font-semibold tracking-tight text-text-primary"
            >
              Modifier les métadonnées de la séance
            </h2>
            <p className="mt-0.5 text-xs text-text-secondary">
              L&apos;ancrage au curriculum et à la séquence reste immuable.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la fenêtre de modification"
            className="rounded-md p-1.5 text-text-muted transition-colors hover:bg-surface-secondary hover:text-text-primary focus:ring-2 focus:ring-primary-cobalt outline-none"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Immutable pinning context (curriculum version, sequence, optional sourceSeanceId) */}
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface-secondary/50 px-3 py-2 text-xs text-text-secondary">
          <Lock className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
          <span>
            Version curriculum :{" "}
            <strong className="font-mono text-text-primary">
              v{template.curriculumVersionNumber}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Séquence :{" "}
            <strong className="font-mono text-text-primary">{template.sequenceCode}</strong> (
            {template.sequenceTitle})
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {template.sourceSeanceId
              ? "Lié à une séance du référentiel (ancrage immuable)"
              : "Modèle autonome (non lié à une séance source)"}
          </span>
        </div>

        {isSuperseded ? (
          <div
            role="status"
            className="rounded-md border border-status-yellow-border bg-status-yellow-light px-3 py-2 text-xs text-status-yellow-fg"
          >
            Cette séance est épinglée sur une version remplacée du curriculum. Les métadonnées ne
            peuvent plus être modifiées.
          </div>
        ) : null}

        {errors.root?.message ? (
          <div
            role="alert"
            className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-xs text-status-red-fg"
          >
            {errors.root.message}
          </div>
        ) : null}

        <form onSubmit={(event) => void onSubmit(event)} className="space-y-4" noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="edit-tpl-code"
                className="mb-1 block text-xs font-medium text-text-primary"
              >
                Code de la séance *
              </label>
              <input
                id="edit-tpl-code"
                type="text"
                disabled={isSuperseded}
                autoComplete="off"
                aria-invalid={Boolean(errors.code)}
                aria-describedby={errors.code ? "edit-tpl-code-error" : undefined}
                {...register("code")}
                className={`${inputClasses} font-mono`}
              />
              {errors.code?.message ? (
                <p id="edit-tpl-code-error" className={errorTextClasses}>
                  {errors.code.message}
                </p>
              ) : null}
            </div>

            <div>
              <label
                htmlFor="edit-tpl-duration"
                className="mb-1 block text-xs font-medium text-text-primary"
              >
                Durée prévue (minutes) *
              </label>
              <input
                id="edit-tpl-duration"
                type="number"
                min={1}
                max={600}
                step={1}
                disabled={isSuperseded}
                aria-invalid={Boolean(errors.plannedMinutes)}
                aria-describedby={errors.plannedMinutes ? "edit-tpl-duration-error" : undefined}
                {...register("plannedMinutes", { valueAsNumber: true })}
                className={`${inputClasses} tabular-nums`}
              />
              {errors.plannedMinutes?.message ? (
                <p id="edit-tpl-duration-error" className={errorTextClasses}>
                  {errors.plannedMinutes.message}
                </p>
              ) : null}
            </div>
          </div>

          <div>
            <label
              htmlFor="edit-tpl-title"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Titre de la séance *
            </label>
            <input
              id="edit-tpl-title"
              type="text"
              disabled={isSuperseded}
              aria-invalid={Boolean(errors.title)}
              aria-describedby={errors.title ? "edit-tpl-title-error" : undefined}
              {...register("title")}
              className={inputClasses}
            />
            {errors.title?.message ? (
              <p id="edit-tpl-title-error" className={errorTextClasses}>
                {errors.title.message}
              </p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="edit-tpl-delivery-type"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Modalité pédagogique *
            </label>
            <select
              id="edit-tpl-delivery-type"
              disabled={isSuperseded}
              aria-invalid={Boolean(errors.deliveryType)}
              aria-describedby={errors.deliveryType ? "edit-tpl-delivery-error" : undefined}
              {...register("deliveryType")}
              className={inputClasses}
            >
              {SESSION_DELIVERY_TYPES.map((type) => (
                <option key={type} value={type}>
                  {DELIVERY_TYPE_LABELS[type]}
                </option>
              ))}
            </select>
            {errors.deliveryType?.message ? (
              <p id="edit-tpl-delivery-error" className={errorTextClasses}>
                {errors.deliveryType.message}
              </p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="edit-tpl-description"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Description / contexte (optionnel)
            </label>
            <textarea
              id="edit-tpl-description"
              rows={3}
              disabled={isSuperseded}
              aria-invalid={Boolean(errors.description)}
              aria-describedby={errors.description ? "edit-tpl-description-error" : undefined}
              {...register("description")}
              className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted outline-none transition-shadow focus:border-transparent focus:ring-2 focus:ring-primary-cobalt disabled:cursor-not-allowed disabled:bg-surface-secondary disabled:text-text-muted"
            />
            {errors.description?.message ? (
              <p id="edit-tpl-description-error" className={errorTextClasses}>
                {errors.description.message}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-md border border-border bg-surface px-4 text-sm font-medium text-text-primary transition-colors hover:bg-surface-secondary"
            >
              Fermer
            </button>
            <button
              type="submit"
              disabled={isSuperseded || isSubmitting || updateMutation.isPending}
              className="h-9 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-primary-cobalt-fg shadow-xs transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {updateMutation.isPending ? "Enregistrement…" : "Enregistrer"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
