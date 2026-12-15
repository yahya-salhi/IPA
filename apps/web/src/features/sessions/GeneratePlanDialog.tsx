import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Bot, X } from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  planGenerationInputsSchema,
  type AiDisableReason,
  type CreateAiRunResponse,
  type PlanGenerationInputs,
  type SessionTemplateSummary,
  type SessionTemplateVersionSummary,
  type SourceIndexStatus,
} from "@ipa/contracts";
import type { z } from "zod";
import { ApiError } from "../../api/api-client";
import { generatePedagogicalPlan, sessionTemplateKeys } from "../../api/session-templates";
import { aiRunsKeys } from "../ai-runs/ai-runs-keys";
import { DISABLE_REASON_LABELS } from "../ai-runs/AiStatusBadges";
import { SOURCE_INDEX_STATUS_LABELS, VERSION_STATUS_LABELS } from "./plan-view-model";

type PlanInputsFormInput = z.input<typeof planGenerationInputsSchema>;
type PlanInputsFormOutput = z.output<typeof planGenerationInputsSchema>;

const PLAN_INPUT_FIELDS = [
  "targetLearnerLevel",
  "localConstraints",
  "planningNotes",
  "includeEnrichment",
] as const;
type PlanInputFieldName = (typeof PLAN_INPUT_FIELDS)[number];

function mapServerFieldToInput(field: string): PlanInputFieldName | null {
  const stripped = field.startsWith("planInputs.") ? field.slice("planInputs.".length) : field;
  return PLAN_INPUT_FIELDS.find((name) => name === stripped) ?? null;
}

function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `plan-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const inputClasses =
  "h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted outline-none transition-shadow focus:border-transparent focus:ring-2 focus:ring-primary-cobalt";
const textareaClasses =
  "w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted outline-none transition-shadow focus:border-transparent focus:ring-2 focus:ring-primary-cobalt";
const errorTextClasses = "mt-1 text-xs text-status-red-fg";

interface GeneratePlanDialogProps {
  template: SessionTemplateSummary;
  versions: readonly SessionTemplateVersionSummary[];
  initialParentVersionId?: string;
  effectiveAiEnabled: boolean;
  aiDisableReasons: readonly AiDisableReason[];
  retrievalStatus: SourceIndexStatus | null;
  hasActiveRun: boolean;
  onClose: () => void;
  onEnqueued: (run: CreateAiRunResponse) => void;
}

/**
 * Template-scoped async generation dialog (`POST /api/session-templates/:sessionId/generate-plan` -> 202).
 * - Generates a stable client `Idempotency-Key` per dialog intent.
 * - Preserves existing approved plans (AC5) — creates a new AI draft version upon completion.
 * - Gracefully disables only AI generation when Kill Switch is OFF or source index is not ready,
 *   while keeping manual authoring/cloning/editing/approval 100% operational.
 * - Never exposes `mockScenario` controls in production UI.
 */
export function GeneratePlanDialog({
  template,
  versions,
  initialParentVersionId,
  effectiveAiEnabled,
  aiDisableReasons,
  retrievalStatus,
  hasActiveRun,
  onClose,
  onEnqueued,
}: GeneratePlanDialogProps) {
  const queryClient = useQueryClient();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());
  const [parentVersionId, setParentVersionId] = useState<string>(initialParentVersionId ?? "");

  const isSuperseded = template.curriculumVersionStatus !== "approved";
  const isIndexUnready = retrievalStatus !== null && retrievalStatus !== "indexed";
  const isBlocked = !effectiveAiEnabled || isIndexUnready || isSuperseded || hasActiveRun;

  const generateMutation = useMutation({
    mutationFn: (planInputs: PlanGenerationInputs) =>
      generatePedagogicalPlan(
        template.id,
        {
          planInputs,
          ...(parentVersionId ? { parentVersionId } : {}),
        },
        idempotencyKeyRef.current,
      ),
    onSuccess: async (accepted) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.detail(template.id) }),
        queryClient.invalidateQueries({ queryKey: aiRunsKeys.all }),
      ]);
      onEnqueued(accepted);
      onClose();
    },
  });

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<PlanInputsFormInput, unknown, PlanInputsFormOutput>({
    resolver: zodResolver(planGenerationInputsSchema),
    defaultValues: {
      targetLearnerLevel: undefined,
      localConstraints: undefined,
      planningNotes: undefined,
      includeEnrichment: true,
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

  const onSubmit = handleSubmit(async (validated) => {
    if (isBlocked) {
      return;
    }
    try {
      await generateMutation.mutateAsync(validated);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === "VALIDATION_FAILED" && error.details.length > 0) {
          let mappedAny = false;
          for (const detail of error.details) {
            const target = mapServerFieldToInput(detail.field);
            if (target) {
              setError(target, { type: "server", message: detail.message });
              mappedAny = true;
            }
          }
          if (!mappedAny) {
            setError("root", { type: "server", message: error.message });
          }
          // Generate a fresh key so the Formateur can re-submit after fixing validation errors.
          idempotencyKeyRef.current = createIdempotencyKey();
          return;
        }
        setError("root", { type: "server", message: error.message });
        return;
      }
      setError("root", {
        type: "server",
        message: "Impossible de soumettre la génération IA. Réessayez.",
      });
    }
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="generate-plan-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-void-indigo/60 p-4"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-lg border border-border bg-surface p-6 shadow-lg outline-none space-y-5"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
              <h2
                id="generate-plan-dialog-title"
                className="text-lg font-semibold tracking-tight text-text-primary"
              >
                Générer un brouillon de plan par IA
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-text-secondary">
              Exécution asynchrone ancrée sur les sources officielles approuvées. Le résultat reste
              un brouillon non approuvé ; aucun plan approuvé existant n&apos;est modifié.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la fenêtre de génération IA"
            className="rounded-md p-1.5 text-text-muted transition-colors hover:bg-surface-secondary hover:text-text-primary focus:ring-2 focus:ring-primary-cobalt outline-none"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Degradation notices — Kill Switch OFF / unindexed / superseded / active run */}
        {!effectiveAiEnabled ? (
          <div
            role="alert"
            className="rounded-md border border-status-yellow-border bg-status-yellow-light p-3 text-xs text-status-yellow-fg space-y-1.5"
          >
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Génération IA désactivée</span>
            </div>
            {aiDisableReasons.length > 0 ? (
              <ul className="list-disc pl-4 space-y-0.5">
                {aiDisableReasons.map((reason) => (
                  <li key={reason}>{DISABLE_REASON_LABELS[reason]}</li>
                ))}
              </ul>
            ) : null}
            <p className="text-text-secondary">
              La rédaction manuelle, le clonage et l&apos;approbation restent pleinement
              opérationnels.{" "}
              <Link to="/formateur/settings" className="font-medium text-primary-cobalt underline">
                Vérifier les paramètres IA
              </Link>
              .
            </p>
          </div>
        ) : null}

        {isIndexUnready ? (
          <div
            role="alert"
            className="rounded-md border border-status-yellow-border bg-status-yellow-light p-3 text-xs text-status-yellow-fg space-y-1"
          >
            <p className="font-semibold">
              Index documentaire non prêt (statut :{" "}
              {retrievalStatus ? SOURCE_INDEX_STATUS_LABELS[retrievalStatus] : "inconnu"})
            </p>
            <p className="text-text-secondary">
              Indexez les documents approuvés de cette matière avant de lancer la génération IA. La
              rédaction manuelle reste disponible.{" "}
              <Link
                to={`/formateur/subjects/${template.subjectId}/curriculum`}
                className="font-medium text-primary-cobalt underline"
              >
                Ouvrir le Studio Curriculum
              </Link>
              .
            </p>
          </div>
        ) : null}

        {hasActiveRun ? (
          <div
            role="status"
            className="rounded-md border border-border bg-surface-secondary/50 p-3 text-xs text-text-secondary"
          >
            Une génération IA est déjà en cours pour ce modèle de séance. Patientez jusqu&apos;à
            son achèvement avant d&apos;en lancer une nouvelle.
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
          {versions.length > 0 ? (
            <div>
              <label
                htmlFor="gen-parent-version"
                className="mb-1 block text-xs font-medium text-text-primary"
              >
                Version de référence pour la lignée (optionnel — jamais modifiée)
              </label>
              <select
                id="gen-parent-version"
                value={parentVersionId}
                onChange={(event) => setParentVersionId(event.target.value)}
                className={inputClasses}
              >
                <option value="">Nouvelle génération indépendante</option>
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    Régénérer à partir de la lignée v{v.versionNumber} (
                    {VERSION_STATUS_LABELS[v.status]})
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-text-muted">
                Enregistre uniquement la traçabilité de lignée côté serveur ; le contenu de
                l&apos;ancienne version reste intact et n&apos;est pas renvoyé au modèle.
              </p>
            </div>
          ) : null}

          <div>
            <label
              htmlFor="gen-learner-level"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Niveau cible des apprenants (optionnel)
            </label>
            <input
              id="gen-learner-level"
              type="text"
              placeholder="Ex. : 1re année BTP Maintenance informatique"
              aria-invalid={Boolean(errors.targetLearnerLevel)}
              aria-describedby={errors.targetLearnerLevel ? "gen-learner-level-error" : undefined}
              {...register("targetLearnerLevel", {
                setValueAs: (v: string) => (v.trim() === "" ? undefined : v),
              })}
              className={inputClasses}
            />
            {errors.targetLearnerLevel?.message ? (
              <p id="gen-learner-level-error" className={errorTextClasses}>
                {errors.targetLearnerLevel.message}
              </p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="gen-local-constraints"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Contraintes locales de l&apos;atelier / matériel (optionnel)
            </label>
            <textarea
              id="gen-local-constraints"
              rows={2}
              placeholder="Ex. : 12 postes disponibles en binômes, pas d'accès Internet en salle TP."
              aria-invalid={Boolean(errors.localConstraints)}
              aria-describedby={errors.localConstraints ? "gen-local-constraints-error" : undefined}
              {...register("localConstraints", {
                setValueAs: (v: string) => (v.trim() === "" ? undefined : v),
              })}
              className={textareaClasses}
            />
            {errors.localConstraints?.message ? (
              <p id="gen-local-constraints-error" className={errorTextClasses}>
                {errors.localConstraints.message}
              </p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="gen-planning-notes"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Notes pédagogiques complémentaires (optionnel)
            </label>
            <textarea
              id="gen-planning-notes"
              rows={3}
              placeholder="Précisez les points d'attention pédagogiques à privilégier (n'incluez jamais de mots de passe ou d'identifiants)."
              aria-invalid={Boolean(errors.planningNotes)}
              aria-describedby={errors.planningNotes ? "gen-planning-notes-error" : undefined}
              {...register("planningNotes", {
                setValueAs: (v: string) => (v.trim() === "" ? undefined : v),
              })}
              className={textareaClasses}
            />
            {errors.planningNotes?.message ? (
              <p id="gen-planning-notes-error" className={errorTextClasses}>
                {errors.planningNotes.message}
              </p>
            ) : null}
          </div>

          <label
            htmlFor="gen-include-enrichment"
            className="flex items-start gap-2.5 rounded-md border border-border bg-surface-secondary/35 p-3 text-xs cursor-pointer"
          >
            <input
              id="gen-include-enrichment"
              type="checkbox"
              {...register("includeEnrichment")}
              className="mt-0.5 h-4 w-4 rounded border-border text-primary-cobalt focus:ring-2 focus:ring-primary-cobalt"
            />
            <span className="space-y-0.5">
              <span className="block font-medium text-text-primary">
                Inclure les enrichissements Formateur approuvés et compatibles
              </span>
              <span className="block text-text-muted">
                Les enrichissements complètent la planification tout en restant strictement séparés
                des exigences officielles du Programme d&apos;études.
              </span>
            </span>
          </label>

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
              disabled={isBlocked || isSubmitting || generateMutation.isPending}
              className="h-9 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-primary-cobalt-fg shadow-xs transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {generateMutation.isPending ? "Envoi en file…" : "Lancer la génération IA"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
