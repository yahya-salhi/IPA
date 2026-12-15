import { useEffect, useMemo, useRef } from "react";
import { X } from "lucide-react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  SESSION_DELIVERY_TYPES,
  createSessionTemplateRequestSchema,
  type CreateSessionTemplateRequest,
  type CurriculumVersionHierarchyResponse,
  type SessionTemplateSummary,
} from "@ipa/contracts";
import type { z } from "zod";
import { ApiError } from "../../api/api-client";
import { createSessionTemplate, sessionTemplateKeys } from "../../api/session-templates";
import { DELIVERY_TYPE_LABELS } from "./plan-view-model";

type CreateSessionTemplateFormInput = z.input<typeof createSessionTemplateRequestSchema>;

const FORM_FIELDS = [
  "sequenceId",
  "sourceSeanceId",
  "code",
  "title",
  "description",
  "plannedMinutes",
  "deliveryType",
] as const;
type FormFieldName = (typeof FORM_FIELDS)[number];

function isFormFieldName(value: string): value is FormFieldName {
  return FORM_FIELDS.some((field) => field === value);
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const inputClasses =
  "h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted outline-none transition-shadow focus:border-transparent focus:ring-2 focus:ring-primary-cobalt";
const errorTextClasses = "mt-1 text-xs text-status-red-fg";

interface CreateSessionTemplateDialogProps {
  hierarchy: CurriculumVersionHierarchyResponse;
  initialSequenceId?: string;
  initialSourceSeanceId?: string | null;
  onClose: () => void;
  onCreated?: (template: SessionTemplateSummary) => void;
}

/**
 * Mounted conditionally by the parent only while open so initial `sequenceId` and
 * `sourceSeanceId` options render synchronously on first paint and background refetches
 * never reset unsaved form inputs.
 */
export function CreateSessionTemplateDialog({
  hierarchy,
  initialSequenceId,
  initialSourceSeanceId = null,
  onClose,
  onCreated,
}: CreateSessionTemplateDialogProps) {
  const queryClient = useQueryClient();
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const allSequences = useMemo(
    () =>
      hierarchy.modules.flatMap((mod) =>
        mod.sequences.map((seq) => ({
          ...seq,
          moduleCode: mod.code,
          moduleTitle: mod.title,
        })),
      ),
    [hierarchy],
  );

  const defaultSequence =
    (initialSequenceId ? allSequences.find((seq) => seq.id === initialSequenceId) : undefined) ??
    allSequences[0] ??
    null;
  const matchedSeance =
    defaultSequence && initialSourceSeanceId
      ? (defaultSequence.seances.find((s) => s.id === initialSourceSeanceId) ?? null)
      : null;

  // RHF consumes `defaultValues` strictly on initial mount; parent keys dialog by initial selection.
  const initialValues: CreateSessionTemplateFormInput = {
    sequenceId: defaultSequence?.id ?? "",
    sourceSeanceId: matchedSeance?.id ?? null,
    code: "",
    title: matchedSeance?.title ?? "",
    description: "",
    plannedMinutes:
      matchedSeance && matchedSeance.plannedMinutes >= 1
        ? Math.min(600, matchedSeance.plannedMinutes)
        : 90,
    deliveryType: "mixed",
  };

  const createMutation = useMutation({
    mutationFn: (payload: CreateSessionTemplateRequest) => createSessionTemplate(payload),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.all });
      onCreated?.(created);
      onClose();
    },
  });

  const {
    control,
    register,
    handleSubmit,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateSessionTemplateFormInput, unknown, CreateSessionTemplateRequest>({
    resolver: zodResolver(createSessionTemplateRequestSchema),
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

  const selectedSequenceId = useWatch({ control, name: "sequenceId" });
  const activeSequence = useMemo(
    () => allSequences.find((seq) => seq.id === selectedSequenceId) ?? null,
    [allSequences, selectedSequenceId],
  );

  const onSubmit = handleSubmit(async (validated) => {
    try {
      await createMutation.mutateAsync(validated);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === "VALIDATION_FAILED" && error.details.length > 0) {
          let mappedAny = false;
          for (const detail of error.details) {
            if (isFormFieldName(detail.field)) {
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
        message: "Impossible de créer le modèle de séance. Réessayez.",
      });
    }
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-session-template-title"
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
              id="create-session-template-title"
              className="text-lg font-semibold tracking-tight text-text-primary"
            >
              Créer un modèle de séance
            </h2>
            <p className="mt-0.5 text-xs text-text-secondary">
              Épinglé sur la version officielle approuvée v{hierarchy.versionNumber}. Ce modèle
              reste indépendant des séances extraites du référentiel.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la fenêtre de création"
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
              htmlFor="create-tpl-sequence"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Séquence officielle *
            </label>
            <select
              id="create-tpl-sequence"
              aria-invalid={Boolean(errors.sequenceId)}
              aria-describedby={errors.sequenceId ? "create-tpl-sequence-error" : undefined}
              {...register("sequenceId", {
                onChange: () => {
                  setValue("sourceSeanceId", null);
                },
              })}
              className={inputClasses}
            >
              {allSequences.length === 0 ? (
                <option value="">Aucune séquence disponible</option>
              ) : (
                allSequences.map((seq) => (
                  <option key={seq.id} value={seq.id}>
                    {seq.moduleCode} › {seq.code} — {seq.title}
                  </option>
                ))
              )}
            </select>
            {errors.sequenceId?.message ? (
              <p id="create-tpl-sequence-error" className={errorTextClasses}>
                {errors.sequenceId.message}
              </p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="create-tpl-source-seance"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Séance du référentiel associée (optionnel)
            </label>
            <select
              id="create-tpl-source-seance"
              aria-invalid={Boolean(errors.sourceSeanceId)}
              aria-describedby={
                errors.sourceSeanceId ? "create-tpl-source-seance-error" : undefined
              }
              {...register("sourceSeanceId", {
                setValueAs: (value: string) => (value === "" ? null : value),
              })}
              className={inputClasses}
            >
              <option value="">Aucune séance du référentiel (modèle autonome)</option>
              {(activeSequence?.seances ?? []).map((seance) => (
                <option key={seance.id} value={seance.id}>
                  {seance.title} ({seance.plannedMinutes} min)
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-text-muted">
              Référence indicative uniquement : la durée prévue ci-dessous reste sous votre
              autorité.
            </p>
            {errors.sourceSeanceId?.message ? (
              <p id="create-tpl-source-seance-error" className={errorTextClasses}>
                {errors.sourceSeanceId.message}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="create-tpl-code"
                className="mb-1 block text-xs font-medium text-text-primary"
              >
                Code de la séance *
              </label>
              <input
                id="create-tpl-code"
                type="text"
                placeholder="Ex. : S01-INTRO"
                autoComplete="off"
                aria-invalid={Boolean(errors.code)}
                aria-describedby={errors.code ? "create-tpl-code-error" : undefined}
                {...register("code")}
                className={`${inputClasses} font-mono`}
              />
              <p className="mt-1 text-xs text-text-muted">
                1–40 caractères ASCII : lettres, chiffres, tirets (-) ou tirets bas (_).
              </p>
              {errors.code?.message ? (
                <p id="create-tpl-code-error" className={errorTextClasses}>
                  {errors.code.message}
                </p>
              ) : null}
            </div>

            <div>
              <label
                htmlFor="create-tpl-duration"
                className="mb-1 block text-xs font-medium text-text-primary"
              >
                Durée prévue (minutes) *
              </label>
              <input
                id="create-tpl-duration"
                type="number"
                min={1}
                max={600}
                step={1}
                aria-invalid={Boolean(errors.plannedMinutes)}
                aria-describedby={errors.plannedMinutes ? "create-tpl-duration-error" : undefined}
                {...register("plannedMinutes", { valueAsNumber: true })}
                className={`${inputClasses} tabular-nums`}
              />
              {errors.plannedMinutes?.message ? (
                <p id="create-tpl-duration-error" className={errorTextClasses}>
                  {errors.plannedMinutes.message}
                </p>
              ) : null}
            </div>
          </div>

          <div>
            <label
              htmlFor="create-tpl-title"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Titre de la séance *
            </label>
            <input
              id="create-tpl-title"
              type="text"
              placeholder="Ex. : Diagnostic matériel d'un poste de travail"
              aria-invalid={Boolean(errors.title)}
              aria-describedby={errors.title ? "create-tpl-title-error" : undefined}
              {...register("title")}
              className={inputClasses}
            />
            {errors.title?.message ? (
              <p id="create-tpl-title-error" className={errorTextClasses}>
                {errors.title.message}
              </p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="create-tpl-delivery-type"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Modalité pédagogique *
            </label>
            <select
              id="create-tpl-delivery-type"
              aria-invalid={Boolean(errors.deliveryType)}
              aria-describedby={errors.deliveryType ? "create-tpl-delivery-error" : undefined}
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
              <p id="create-tpl-delivery-error" className={errorTextClasses}>
                {errors.deliveryType.message}
              </p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="create-tpl-description"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Description / contexte (optionnel)
            </label>
            <textarea
              id="create-tpl-description"
              rows={3}
              placeholder="Précisez le contexte pédagogique ou le lien avec les séances voisines."
              aria-invalid={Boolean(errors.description)}
              aria-describedby={errors.description ? "create-tpl-description-error" : undefined}
              {...register("description")}
              className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted outline-none transition-shadow focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
            />
            {errors.description?.message ? (
              <p id="create-tpl-description-error" className={errorTextClasses}>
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
              Annuler
            </button>
            <button
              type="submit"
              disabled={isSubmitting || createMutation.isPending || allSequences.length === 0}
              className="h-9 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-primary-cobalt-fg shadow-xs transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {createMutation.isPending ? "Création…" : "Créer la séance"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
