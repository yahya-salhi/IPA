import { useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  PEDAGOGICAL_PLAN_SCHEMA_VERSION,
  PLAN_ACTIVITY_PHASES,
  PLAN_ASSESSMENT_METHODS,
  PLAN_RESOURCE_CATEGORIES,
  PLAN_RESOURCE_REQUIREMENT_LEVELS,
  SESSION_DELIVERY_TYPES,
  pedagogicalPlanContentSchema,
  type BaselineOfficialObjective,
  type PedagogicalPlanContent,
  type SessionTemplateSummary,
  type SessionTemplateVersionDetail,
  type TemplatePlanningBaseline,
} from "@ipa/contracts";
import type { z } from "zod";
import { ApiError } from "../../api/api-client";
import {
  createManualPlanVersion,
  sessionTemplateKeys,
  updatePlanVersionDraft,
} from "../../api/session-templates";
import {
  ACTIVITY_PHASE_LABELS,
  ASSESSMENT_METHOD_LABELS,
  DELIVERY_TYPE_LABELS,
  OBJECTIVE_CLASSIFICATION_LABELS,
  RESOURCE_CATEGORY_LABELS,
  RESOURCE_REQUIREMENT_LABELS,
  computeTotalActivityMinutes,
  formatFrenchDateTime,
  getVersionStatusBadgeMeta,
  resolvePlanVisualState,
} from "./plan-view-model";

type PlanFormInput = z.input<typeof pedagogicalPlanContentSchema>;
type PlanFormOutput = z.output<typeof pedagogicalPlanContentSchema>;

const ROOT_SCALAR_FIELDS = [
  "title",
  "description",
  "learnerLevel",
  "plannedMinutes",
  "deliveryType",
  "competencyCodes",
  "prerequisites",
  "safetyInstructions",
] as const;
type RootScalarField = (typeof ROOT_SCALAR_FIELDS)[number];

function isRootScalarField(value: string): value is RootScalarField {
  return ROOT_SCALAR_FIELDS.some((field) => field === value);
}

/**
 * Generates a collision-free prefixed ID (`obj-N`, `m-N`, `r-N`) using `maxNumericSuffix + 1`
 * so deleting an earlier row never produces duplicate IDs on subsequent appends.
 */
function nextPrefixedId(prefix: string, existingIds: ReadonlyArray<string | undefined>): string {
  let maxNum = 0;
  const matcher = new RegExp(`^${prefix}-(\\d+)$`);
  for (const id of existingIds) {
    if (!id) continue;
    const match = matcher.exec(id);
    if (match?.[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  return `${prefix}-${maxNum + 1}`;
}

const inputClasses =
  "h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted outline-none transition-shadow focus:border-transparent focus:ring-2 focus:ring-primary-cobalt disabled:cursor-not-allowed disabled:bg-surface-secondary disabled:text-text-muted";
const textareaClasses =
  "w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted outline-none transition-shadow focus:border-transparent focus:ring-2 focus:ring-primary-cobalt disabled:cursor-not-allowed disabled:bg-surface-secondary disabled:text-text-muted";
const errorTextClasses = "mt-1 text-xs text-status-red-fg";

function createBlankPlanDefaults(
  template: SessionTemplateSummary,
  baseline: TemplatePlanningBaseline,
): PlanFormInput {
  const firstCompetency = baseline.officialCompetencies[0]?.code;
  return {
    schemaVersion: PEDAGOGICAL_PLAN_SCHEMA_VERSION,
    title: template.title,
    description: template.description ?? "",
    learnerLevel: "",
    plannedMinutes: template.plannedMinutes,
    deliveryType: template.deliveryType,
    prerequisites: [],
    learningObjectives: [
      {
        objectiveId: "obj-1",
        statement: "",
        classification: "instructor_defined",
        competencyCodes: firstCompetency ? [firstCompetency] : [],
        verifiedSourceRefs: [],
      },
    ],
    competencyCodes: firstCompetency ? [firstCompetency] : [],
    pedagogicalMethods: [
      {
        methodId: "m-1",
        name: "Exposé interactif",
        rationale: "Introduit les notions clés avec vérification immédiate de la compréhension.",
      },
    ],
    activities: [
      {
        order: 1,
        title: "Activité principale de la séance",
        phase: "guided_practice",
        durationMinutes: template.plannedMinutes,
        description: "",
        methodId: "m-1",
        instructorRole: "",
        learnerActivity: "",
        competencyCodes: firstCompetency ? [firstCompetency] : [],
        resourceIds: [],
      },
    ],
    resources: [],
    safetyInstructions: [],
    assessmentApproach: {
      summary: "",
      methods: ["formative_check"],
      evaluationCriteriaCodes: [],
      observableEvidence: [""],
      requiresEvaluationGuideReview: false,
    },
  };
}

function getClassificationBadgeClass(
  classification: PedagogicalPlanContent["learningObjectives"][number]["classification"],
): string {
  if (classification === "official_requirement") {
    return "border-primary-cobalt-border bg-primary-cobalt-light text-primary-cobalt";
  }
  if (classification === "officially_derived") {
    return "border-border bg-surface-secondary text-text-primary";
  }
  return "border-status-yellow-border bg-status-yellow-light text-status-yellow-fg";
}

interface PedagogicalPlanEditorProps {
  mode: "create_blank" | "version";
  sessionId: string;
  template: SessionTemplateSummary;
  planningBaseline: TemplatePlanningBaseline;
  version: SessionTemplateVersionDetail | null;
  cloneSourceVersionNumber: number | null;
  onNavigateToVersion: (versionId: string) => void;
  onSavedVersion: (saved: SessionTemplateVersionDetail, createdNew: boolean) => void;
  onReloadFromServer: () => Promise<void>;
  onCancelBlank?: () => void;
  onTier1Errors?: (errors: string[]) => void;
}

/**
 * Canonical `PedagogicalPlanContent v1.0` RHF + Zod editor/viewer (ADR-10 §2.3 & §2.7).
 * - Client-side blank manual shell creates zero DB rows until valid `POST .../versions`.
 * - Enforces exact 4-state AI-draft visual grammar & read-only locking on non-draft / superseded versions.
 * - Official objective picker attaches backend-issued `baseline:objective:*` keys verbatim (never synthesized).
 * - Preserves unsaved local edits on `409 CONFLICT` with explicit server-reload button.
 */
export function PedagogicalPlanEditor({
  mode,
  sessionId,
  template,
  planningBaseline,
  version,
  cloneSourceVersionNumber,
  onNavigateToVersion,
  onSavedVersion,
  onReloadFromServer,
  onCancelBlank,
  onTier1Errors,
}: PedagogicalPlanEditorProps) {
  const queryClient = useQueryClient();
  const isSuperseded = template.curriculumVersionStatus !== "approved";
  const isReadOnly =
    mode === "version"
      ? version === null || version.status !== "draft" || isSuperseded
      : isSuperseded;

  const [conflictBanner, setConflictBanner] = useState<string | null>(null);
  const [saveSuccessNotice, setSaveSuccessNotice] = useState<string | null>(null);
  const [localTier1Errors, setLocalTier1Errors] = useState<string[]>([]);
  const [selectedOfficialObjectiveRef, setSelectedOfficialObjectiveRef] = useState<string>(
    planningBaseline.officialObjectives[0]?.baselineRef ?? "",
  );
  const [newPrerequisite, setNewPrerequisite] = useState("");
  const [newSafetyInstruction, setNewSafetyInstruction] = useState("");
  const [newEvidenceItem, setNewEvidenceItem] = useState("");
  const [newManualCompetencyCode, setNewManualCompetencyCode] = useState("");
  const [activeRevisionId, setActiveRevisionId] = useState<string>(version?.revisionId ?? "");

  const initialValues: PlanFormInput =
    mode === "create_blank" || version === null
      ? createBlankPlanDefaults(template, planningBaseline)
      : version.content;

  const {
    control,
    register,
    handleSubmit,
    getValues,
    setValue,
    reset,
    setError,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<PlanFormInput, unknown, PlanFormOutput>({
    resolver: zodResolver(pedagogicalPlanContentSchema),
    defaultValues: initialValues,
  });

  // Synchronize activeRevisionId & content when an unedited version refreshes from server (e.g., Revalidate).
  useEffect(() => {
    if (version && !isDirty && version.revisionId !== activeRevisionId) {
      setActiveRevisionId(version.revisionId);
      reset(version.content);
    }
  }, [version, isDirty, activeRevisionId, reset]);

  const objectivesArray = useFieldArray({ control, name: "learningObjectives" });
  const methodsArray = useFieldArray({ control, name: "pedagogicalMethods" });
  const activitiesArray = useFieldArray({ control, name: "activities" });
  const resourcesArray = useFieldArray({ control, name: "resources" });

  const watchedActivities = useWatch({ control, name: "activities" }) ?? [];
  const watchedPlannedMinutes =
    useWatch({ control, name: "plannedMinutes" }) ?? template.plannedMinutes;
  const watchedCompetencies = useWatch({ control, name: "competencyCodes" }) ?? [];
  const watchedPrerequisites = useWatch({ control, name: "prerequisites" }) ?? [];
  const watchedSafety = useWatch({ control, name: "safetyInstructions" }) ?? [];
  const watchedMethods = useWatch({ control, name: "pedagogicalMethods" }) ?? [];
  const watchedResources = useWatch({ control, name: "resources" }) ?? [];
  const watchedObjectives = useWatch({ control, name: "learningObjectives" }) ?? [];
  const watchedAssessmentMethods = useWatch({ control, name: "assessmentApproach.methods" }) ?? [];
  const watchedAssessmentCriteria =
    useWatch({ control, name: "assessmentApproach.evaluationCriteriaCodes" }) ?? [];
  const watchedObservableEvidence =
    useWatch({ control, name: "assessmentApproach.observableEvidence" }) ?? [];

  const totalActivityMinutes = computeTotalActivityMinutes(
    watchedActivities.map((a) => ({ durationMinutes: Number(a?.durationMinutes ?? 0) })),
  );
  const durationDelta = totalActivityMinutes - Number(watchedPlannedMinutes || 0);

  const saveMutation = useMutation({
    mutationFn: async (content: PedagogicalPlanContent) => {
      const normalizedContent: PedagogicalPlanContent = {
        ...content,
        activities: content.activities.map((activity, idx) => ({
          ...activity,
          order: idx + 1,
        })),
      };
      if (mode === "create_blank") {
        return createManualPlanVersion(sessionId, { content: normalizedContent });
      }
      if (!version) {
        throw new Error("Aucune version active à enregistrer.");
      }
      return updatePlanVersionDraft(sessionId, version.id, {
        expectedRevisionId: activeRevisionId || version.revisionId,
        content: normalizedContent,
      });
    },
    onSuccess: async (saved) => {
      setConflictBanner(null);
      setLocalTier1Errors([]);
      onTier1Errors?.([]);
      // Update version cache immediately BEFORE reset() so the revision sync effect never sees stale cache.
      queryClient.setQueryData(sessionTemplateKeys.version(sessionId, saved.id), saved);
      setActiveRevisionId(saved.revisionId);
      reset(saved.content);
      setSaveSuccessNotice(
        mode === "create_blank"
          ? `Version manuelle v${saved.versionNumber} créée et validée.`
          : `Modifications enregistrées sur v${saved.versionNumber}.`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.all }),
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.detail(sessionId) }),
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.versions(sessionId) }),
        queryClient.invalidateQueries({
          queryKey: sessionTemplateKeys.versionHistory(sessionId, saved.id),
        }),
      ]);
      onSavedVersion(saved, mode === "create_blank");
    },
  });

  const onSubmit = handleSubmit(async (validated) => {
    if (isReadOnly) return;
    setSaveSuccessNotice(null);
    setConflictBanner(null);
    setLocalTier1Errors([]);
    try {
      await saveMutation.mutateAsync(validated);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === "CONFLICT") {
          // ADR-10 §2.7: Preserve unsaved local edits; offer explicit reload without silently overwriting.
          setConflictBanner(
            `${error.message} Vos modifications locales ont été conservées ci-dessous ; rechargez la révision serveur avant de réessayer.`,
          );
          return;
        }
        if (error.code === "VALIDATION_FAILED") {
          const remaining: string[] = [];
          for (const detail of error.details) {
            const stripped = detail.field.startsWith("content.")
              ? detail.field.slice("content.".length)
              : detail.field;
            if (isRootScalarField(stripped)) {
              setError(stripped, { type: "server", message: detail.message });
            } else if (stripped === "assessmentApproach.summary") {
              setError("assessmentApproach.summary", { type: "server", message: detail.message });
            } else if (stripped === "assessmentApproach.methods") {
              setError("assessmentApproach.methods", { type: "server", message: detail.message });
            } else {
              remaining.push(`${detail.field} : ${detail.message}`);
            }
          }
          const allTier1 =
            error.details.length > 0
              ? error.details.map((d) => `${d.field} : ${d.message}`)
              : [error.message];
          setLocalTier1Errors(remaining.length > 0 ? remaining : allTier1);
          onTier1Errors?.(allTier1);
          setError("root", { type: "server", message: error.message });
          return;
        }
        setError("root", { type: "server", message: error.message });
        return;
      }
      setError("root", {
        type: "server",
        message: "Impossible d'enregistrer ce plan pédagogique. Réessayez.",
      });
    }
  });

  function handleAddOfficialObjective() {
    if (isReadOnly || !selectedOfficialObjectiveRef) return;
    const picked: BaselineOfficialObjective | undefined = planningBaseline.officialObjectives.find(
      (obj) => obj.baselineRef === selectedOfficialObjectiveRef,
    );
    if (!picked) return;

    const nextId = nextPrefixedId(
      "obj",
      watchedObjectives.map((item) => item?.objectiveId),
    );
    // ADR-06 §4.3 & ADR-10 D4 Clarification 3: attach exact backend-issued baselineRef + verbatim officialText.
    objectivesArray.append({
      objectiveId: nextId,
      statement: picked.officialText,
      classification: "official_requirement",
      competencyCodes: watchedCompetencies.slice(0, 1),
      verifiedSourceRefs: [
        {
          refKind: "structured_baseline",
          baselineRef: picked.baselineRef,
          chunkId: null,
          origin: "official",
          documentCategory: null,
          documentVersionId: null,
          amendmentId: null,
          location: null,
        },
      ],
    });
  }

  function handleAddManualObjective() {
    if (isReadOnly) return;
    const nextId = nextPrefixedId(
      "obj",
      watchedObjectives.map((item) => item?.objectiveId),
    );
    objectivesArray.append({
      objectiveId: nextId,
      statement: "",
      classification: "instructor_defined",
      competencyCodes: [],
      verifiedSourceRefs: [],
    });
  }

  function toggleStringInField(
    field: "competencyCodes" | "assessmentApproach.evaluationCriteriaCodes",
    code: string,
  ) {
    if (isReadOnly) return;
    const current = getValues(field) ?? [];
    const next = current.includes(code)
      ? current.filter((item) => item !== code)
      : [...current, code];
    setValue(field, next, { shouldDirty: true, shouldValidate: true });
  }

  function toggleObjectiveCompetency(index: number, code: string) {
    if (isReadOnly) return;
    const current = getValues(`learningObjectives.${index}.competencyCodes`) ?? [];
    const next = current.includes(code)
      ? current.filter((item) => item !== code)
      : [...current, code];
    setValue(`learningObjectives.${index}.competencyCodes`, next, {
      shouldDirty: true,
      shouldValidate: true,
    });
  }

  function toggleActivityTag(index: number, key: "competencyCodes" | "resourceIds", value: string) {
    if (isReadOnly) return;
    const current = getValues(`activities.${index}.${key}`) ?? [];
    const next = current.includes(value)
      ? current.filter((item) => item !== value)
      : [...current, value];
    setValue(`activities.${index}.${key}`, next, { shouldDirty: true, shouldValidate: true });
  }

  function toggleAssessmentMethod(
    method: PedagogicalPlanContent["assessmentApproach"]["methods"][number],
  ) {
    if (isReadOnly) return;
    const current = getValues("assessmentApproach.methods") ?? [];
    const next = current.includes(method)
      ? current.filter((m) => m !== method)
      : [...current, method];
    setValue("assessmentApproach.methods", next, { shouldDirty: true, shouldValidate: true });
  }

  const visualState =
    mode === "version" && version
      ? resolvePlanVisualState(version, cloneSourceVersionNumber)
      : {
          kind: "manual_draft" as const,
          isDashedAiDraft: false,
          aiTagText: null,
          containerClassName: "rounded-lg border border-border bg-surface",
          screenReaderAnnouncement:
            "Nouveau brouillon manuel côté client, non encore enregistré en base.",
          isManualClone: false,
          cloneSourceVersionNumber: null,
        };

  const statusBadge =
    mode === "version" && version ? getVersionStatusBadgeMeta(version) : null;

  return (
    <section
      aria-label={
        mode === "create_blank"
          ? "Éditeur de nouveau plan pédagogique manuel"
          : `Plan pédagogique version v${version?.versionNumber ?? ""}`
      }
      className={`${visualState.containerClassName} p-6 shadow-xs space-y-6`}
    >
      {/* Screen-reader announcement of AI/manual/approved state (never color/border alone) */}
      <span className="sr-only">{visualState.screenReaderAnnouncement}</span>

      {/* Top editor header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight text-text-primary">
              {mode === "create_blank"
                ? "Nouveau plan manuel (non enregistré)"
                : `Plan pédagogique — v${version?.versionNumber ?? ""}`}
            </h2>
            {statusBadge ? (
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusBadge.className}`}
              >
                {statusBadge.label}
              </span>
            ) : null}
            {visualState.aiTagText ? (
              <span className="inline-flex items-center rounded-sm border border-synthesis-purple-border bg-synthesis-purple-light px-2 py-0.5 font-mono text-xs text-synthesis-purple-dark">
                {visualState.aiTagText}
              </span>
            ) : null}
            {isReadOnly && mode === "version" ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-secondary px-2 py-0.5 text-[11px] font-medium text-text-secondary">
                <Lock className="h-3 w-3" aria-hidden="true" />
                <span>Lecture seule</span>
              </span>
            ) : null}
          </div>

          {mode === "create_blank" ? (
            <p className="text-xs text-text-secondary">
              Ce brouillon vierge reste local tant que vous ne cliquez pas sur « Créer le brouillon
              manuel ». Aucune ligne n&apos;est enregistrée en base avant soumission valide.
            </p>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {mode === "create_blank" && onCancelBlank ? (
            <button
              type="button"
              onClick={onCancelBlank}
              className="h-9 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
            >
              Annuler le brouillon vierge
            </button>
          ) : null}
        </div>
      </div>

      {/* Manual clone explicit lineage banner (ADR-10 §2.3 Precedence 3) */}
      {visualState.isManualClone && version?.parentVersionId ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-secondary/50 px-3.5 py-2.5 text-xs text-text-secondary"
        >
          <p>
            Copie manuelle créée depuis{" "}
            <strong className="font-mono text-text-primary">
              v{visualState.cloneSourceVersionNumber ?? "?"}
            </strong>
            . La provenance IA d&apos;origine reste consultable sur la version source.
          </p>
          <button
            type="button"
            onClick={() => onNavigateToVersion(version.parentVersionId!)}
            className="font-medium text-primary-cobalt hover:underline"
          >
            Consulter la version source →
          </button>
        </div>
      ) : null}

      {/* Immutable status callouts (approved / rejected / archived) */}
      {mode === "version" && version?.status === "approved" ? (
        <div
          role="status"
          className="rounded-md border border-primary-cobalt-border bg-primary-cobalt-light/50 p-3.5 text-xs space-y-1"
        >
          <div className="flex items-center gap-1.5 font-semibold text-primary-cobalt">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Plan approuvé le {formatFrenchDateTime(version.approvedAt)}</span>
          </div>
          {version.approvalNote ? (
            <p className="text-text-primary">Note d&apos;approbation : « {version.approvalNote} »</p>
          ) : null}
          {version.acknowledgedWarnings &&
          version.acknowledgedWarnings.acknowledgedWarningCodes.length > 0 ? (
            <p className="text-text-secondary">
              Avertissements confirmés à l&apos;approbation :{" "}
              <span className="font-mono">
                {version.acknowledgedWarnings.acknowledgedWarningCodes.join(", ")}
              </span>
            </p>
          ) : null}
        </div>
      ) : null}

      {mode === "version" && version?.status === "rejected" ? (
        <div
          role="status"
          className="rounded-md border border-status-red-border bg-status-red-light/50 p-3.5 text-xs space-y-1"
        >
          <p className="font-semibold text-status-red-fg">
            Version rejetée le {formatFrenchDateTime(version.rejectedAt)}
          </p>
          {version.rejectionReason ? (
            <p className="text-text-primary">Motif : « {version.rejectionReason} »</p>
          ) : null}
        </div>
      ) : null}

      {mode === "version" && version?.status === "archived" ? (
        <div
          role="status"
          className="rounded-md border border-border bg-surface-secondary/50 p-3.5 text-xs space-y-1"
        >
          <p className="font-semibold text-text-primary">
            Version archivée le {formatFrenchDateTime(version.archivedAt)}
          </p>
          {version.archiveNote ? (
            <p className="text-text-secondary">Note : « {version.archiveNote} »</p>
          ) : null}
        </div>
      ) : null}

      {/* Optimistic concurrency 409 CONFLICT recovery banner — preserves unsaved local edits */}
      {conflictBanner ? (
        <div
          role="alert"
          className="rounded-md border border-status-yellow-border bg-status-yellow-light p-3.5 text-xs text-status-yellow-fg space-y-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>{conflictBanner}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              setConflictBanner(null);
              void onReloadFromServer();
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Recharger la version serveur</span>
          </button>
        </div>
      ) : null}

      {saveSuccessNotice ? (
        <div
          role="status"
          className="rounded-md border border-primary-cobalt-border bg-primary-cobalt-light/50 px-3 py-2 text-xs text-primary-cobalt"
        >
          {saveSuccessNotice}
        </div>
      ) : null}

      {errors.root?.message || localTier1Errors.length > 0 ? (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-xs text-status-red-fg space-y-1"
        >
          {errors.root?.message ? <p className="font-medium">{errors.root.message}</p> : null}
          {localTier1Errors.length > 0 ? (
            <ul className="list-disc pl-4 space-y-0.5">
              {localTier1Errors.map((msg, idx) => (
                <li key={`${idx}-${msg}`}>{msg}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <form onSubmit={(event) => void onSubmit(event)} className="space-y-6" noValidate>
        {/* Section 1: Framing & Prerequisites */}
        <fieldset disabled={isReadOnly} className="space-y-4">
          <legend className="text-sm font-semibold text-text-primary">
            1. Cadrage pédagogique et prérequis
          </legend>

          <div>
            <label htmlFor="plan-title" className="mb-1 block text-xs font-medium text-text-primary">
              Titre du plan *
            </label>
            <input
              id="plan-title"
              type="text"
              aria-invalid={Boolean(errors.title)}
              aria-describedby={errors.title ? "plan-title-error" : undefined}
              {...register("title")}
              className={inputClasses}
            />
            {errors.title?.message ? (
              <p id="plan-title-error" className={errorTextClasses}>
                {errors.title.message}
              </p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="plan-description"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Description générale *
            </label>
            <textarea
              id="plan-description"
              rows={3}
              aria-invalid={Boolean(errors.description)}
              aria-describedby={errors.description ? "plan-description-error" : undefined}
              {...register("description")}
              className={textareaClasses}
            />
            {errors.description?.message ? (
              <p id="plan-description-error" className={errorTextClasses}>
                {errors.description.message}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="plan-learner-level"
                className="mb-1 block text-xs font-medium text-text-primary"
              >
                Niveau des apprenants *
              </label>
              <input
                id="plan-learner-level"
                type="text"
                placeholder="Ex. : 1re année BTP"
                aria-invalid={Boolean(errors.learnerLevel)}
                aria-describedby={errors.learnerLevel ? "plan-learner-level-error" : undefined}
                {...register("learnerLevel")}
                className={inputClasses}
              />
              {errors.learnerLevel?.message ? (
                <p id="plan-learner-level-error" className={errorTextClasses}>
                  {errors.learnerLevel.message}
                </p>
              ) : null}
            </div>

            <div>
              <label
                htmlFor="plan-planned-minutes"
                className="mb-1 block text-xs font-medium text-text-primary"
              >
                Durée prévue (minutes) *
              </label>
              <input
                id="plan-planned-minutes"
                type="number"
                min={1}
                max={600}
                step={1}
                aria-invalid={Boolean(errors.plannedMinutes)}
                aria-describedby={errors.plannedMinutes ? "plan-planned-minutes-error" : undefined}
                {...register("plannedMinutes", { valueAsNumber: true })}
                className={`${inputClasses} tabular-nums`}
              />
              {errors.plannedMinutes?.message ? (
                <p id="plan-planned-minutes-error" className={errorTextClasses}>
                  {errors.plannedMinutes.message}
                </p>
              ) : null}
            </div>

            <div>
              <label
                htmlFor="plan-delivery-type"
                className="mb-1 block text-xs font-medium text-text-primary"
              >
                Modalité *
              </label>
              <select
                id="plan-delivery-type"
                aria-invalid={Boolean(errors.deliveryType)}
                {...register("deliveryType")}
                className={inputClasses}
              >
                {SESSION_DELIVERY_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {DELIVERY_TYPE_LABELS[type]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Prerequisites */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-text-primary">
              Prérequis ({watchedPrerequisites.length})
            </span>
            {watchedPrerequisites.length > 0 ? (
              <ul className="space-y-1.5">
                {watchedPrerequisites.map((item, idx) => (
                  <li
                    key={`prereq-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface-secondary/35 px-3 py-1.5 text-xs"
                  >
                    <span className="text-text-primary">{item}</span>
                    {!isReadOnly ? (
                      <button
                        type="button"
                        aria-label={`Retirer le prérequis ${item}`}
                        onClick={() => {
                          const next = watchedPrerequisites.filter((_, i) => i !== idx);
                          setValue("prerequisites", next, {
                            shouldDirty: true,
                            shouldValidate: true,
                          });
                        }}
                        className="text-text-muted hover:text-status-red-fg"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}

            {!isReadOnly ? (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  aria-label="Nouveau prérequis"
                  value={newPrerequisite}
                  onChange={(event) => setNewPrerequisite(event.target.value)}
                  placeholder="Ajouter un prérequis…"
                  className={inputClasses}
                />
                <button
                  type="button"
                  disabled={newPrerequisite.trim().length < 2}
                  onClick={() => {
                    const trimmed = newPrerequisite.trim();
                    if (trimmed.length < 2) return;
                    setValue("prerequisites", [...watchedPrerequisites, trimmed], {
                      shouldDirty: true,
                      shouldValidate: true,
                    });
                    setNewPrerequisite("");
                  }}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Ajouter</span>
                </button>
              </div>
            ) : null}
          </div>
        </fieldset>

        {/* Section 2: Learning Objectives + Official Baseline Picker */}
        <fieldset disabled={isReadOnly} className="space-y-3 border-t border-border pt-5">
          <legend className="text-sm font-semibold text-text-primary">
            2. Objectifs d&apos;apprentissage ({objectivesArray.fields.length})
          </legend>

          {!isReadOnly ? (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleAddManualObjective}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-text-primary hover:bg-surface-secondary"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ajouter un objectif Formateur</span>
              </button>
            </div>
          ) : null}

          {/* Authoritative official objective picker (C1 Clarification 3 — zero client key synthesis) */}
          {!isReadOnly && planningBaseline.officialObjectives.length > 0 ? (
            <div className="rounded-md border border-border bg-surface-secondary/40 p-3 space-y-2 text-xs">
              <div className="flex items-center gap-1.5 font-medium text-text-primary">
                <BookOpen className="h-3.5 w-3.5 text-primary-cobalt" aria-hidden="true" />
                <span>Importer un objectif officiel du référentiel (verbatim)</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Sélectionner un objectif officiel du référentiel"
                  value={selectedOfficialObjectiveRef}
                  onChange={(event) => setSelectedOfficialObjectiveRef(event.target.value)}
                  className="h-9 min-w-[220px] flex-1 rounded-md border border-border bg-surface px-3 text-xs text-text-primary outline-none focus:ring-2 focus:ring-primary-cobalt"
                >
                  {planningBaseline.officialObjectives.map((obj) => (
                    <option key={obj.baselineRef} value={obj.baselineRef}>
                      [{obj.scope === "sequence" ? "Séquence" : "Module"}] {obj.officialText}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddOfficialObjective}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-primary-cobalt-fg hover:bg-primary-cobalt-hover"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Insérer l&apos;objectif officiel</span>
                </button>
              </div>
              <p className="text-[11px] text-text-muted">
                La classification officielle est vérifiée côté serveur sur l&apos;énoncé exact ;
                toute reformulation reclasse automatiquement l&apos;objectif en « Défini par le
                Formateur ».
              </p>
            </div>
          ) : null}

          {errors.learningObjectives?.root?.message ? (
            <p className={errorTextClasses}>{errors.learningObjectives.root.message}</p>
          ) : null}

          <div className="space-y-3">
            {objectivesArray.fields.map((field, index) => {
              const currentObj = watchedObjectives[index];
              const classification = currentObj?.classification ?? "instructor_defined";
              const objCompCodes = currentObj?.competencyCodes ?? [];
              const stmtError = errors.learningObjectives?.[index]?.statement?.message;
              return (
                <div
                  key={field.id}
                  className="rounded-md border border-border bg-surface p-3.5 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-text-secondary">
                        {currentObj?.objectiveId ?? `obj-${index + 1}`}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-sm border px-2 py-0.5 font-mono text-[11px] ${getClassificationBadgeClass(classification)}`}
                      >
                        {OBJECTIVE_CLASSIFICATION_LABELS[classification]}
                      </span>
                    </div>
                    {!isReadOnly && objectivesArray.fields.length > 1 ? (
                      <button
                        type="button"
                        aria-label={`Supprimer l'objectif ${index + 1}`}
                        onClick={() => objectivesArray.remove(index)}
                        className="text-text-muted hover:text-status-red-fg"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>

                  <div>
                    <label
                      htmlFor={`plan-obj-statement-${index}`}
                      className="mb-1 block text-xs font-medium text-text-primary"
                    >
                      Énoncé de l&apos;objectif *
                    </label>
                    <textarea
                      id={`plan-obj-statement-${index}`}
                      rows={2}
                      aria-invalid={Boolean(stmtError)}
                      aria-describedby={stmtError ? `plan-obj-statement-error-${index}` : undefined}
                      {...register(`learningObjectives.${index}.statement`)}
                      className={textareaClasses}
                    />
                    {stmtError ? (
                      <p id={`plan-obj-statement-error-${index}`} className={errorTextClasses}>
                        {stmtError}
                      </p>
                    ) : null}
                  </div>

                  {planningBaseline.officialCompetencies.length > 0 ? (
                    <div className="space-y-1">
                      <span className="block text-[11px] font-medium text-text-secondary">
                        Compétences associées à cet objectif
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {planningBaseline.officialCompetencies.map((comp) => (
                          <label
                            key={`${field.id}-${comp.code}`}
                            className="inline-flex items-center gap-1 rounded-sm border border-border bg-surface-secondary/40 px-2 py-0.5 font-mono text-[11px] text-text-primary cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={objCompCodes.includes(comp.code)}
                              onChange={() => toggleObjectiveCompetency(index, comp.code)}
                              className="h-3 w-3 rounded border-border text-primary-cobalt"
                            />
                            <span>{comp.code}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </fieldset>

        {/* Section 3: Official Competency Codes */}
        <fieldset disabled={isReadOnly} className="space-y-3 border-t border-border pt-5">
          <legend className="text-sm font-semibold text-text-primary">
            3. Compétences officielles visées ({watchedCompetencies.length})
          </legend>

          {planningBaseline.officialCompetencies.length > 0 ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {planningBaseline.officialCompetencies.map((comp) => {
                const checked = watchedCompetencies.includes(comp.code);
                return (
                  <label
                    key={comp.baselineRef}
                    className="flex items-start gap-2 rounded-md border border-border bg-surface-secondary/30 p-2.5 text-xs cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleStringInField("competencyCodes", comp.code)}
                      className="mt-0.5 h-4 w-4 rounded border-border text-primary-cobalt focus:ring-2 focus:ring-primary-cobalt"
                    />
                    <span className="space-y-0.5">
                      <span className="inline-flex items-center rounded-sm border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] text-text-primary">
                        [Programme d&apos;études : {comp.code}]
                      </span>
                      <span className="block text-text-secondary">{comp.description}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          ) : !isReadOnly ? (
            <div className="flex items-center gap-2">
              <input
                type="text"
                aria-label="Code de compétence officiel"
                value={newManualCompetencyCode}
                onChange={(event) => setNewManualCompetencyCode(event.target.value)}
                placeholder="Ex. : C1.1"
                className={`${inputClasses} font-mono`}
              />
              <button
                type="button"
                disabled={newManualCompetencyCode.trim().length === 0}
                onClick={() => {
                  const code = newManualCompetencyCode.trim();
                  if (!code || watchedCompetencies.includes(code)) return;
                  setValue("competencyCodes", [...watchedCompetencies, code], {
                    shouldDirty: true,
                    shouldValidate: true,
                  });
                  setNewManualCompetencyCode("");
                }}
                className="h-9 shrink-0 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary disabled:opacity-50"
              >
                Ajouter
              </button>
            </div>
          ) : null}
          {errors.competencyCodes?.message ? (
            <p id="plan-competencies-error" className={errorTextClasses}>
              {errors.competencyCodes.message}
            </p>
          ) : null}
        </fieldset>

        {/* Section 4: Pedagogical Methods */}
        <fieldset disabled={isReadOnly} className="space-y-3 border-t border-border pt-5">
          <legend className="text-sm font-semibold text-text-primary">
            4. Méthodes pédagogiques ({methodsArray.fields.length})
          </legend>

          {!isReadOnly ? (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() =>
                  methodsArray.append({
                    methodId: nextPrefixedId(
                      "m",
                      watchedMethods.map((m) => m?.methodId),
                    ),
                    name: "",
                    rationale: "",
                  })
                }
                className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-text-primary hover:bg-surface-secondary"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ajouter une méthode</span>
              </button>
            </div>
          ) : null}

          <div className="space-y-3">
            {methodsArray.fields.map((field, index) => {
              const nameErr = errors.pedagogicalMethods?.[index]?.name?.message;
              const ratErr = errors.pedagogicalMethods?.[index]?.rationale?.message;
              return (
                <div
                  key={field.id}
                  className="rounded-md border border-border bg-surface p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-text-secondary">
                      {watchedMethods[index]?.methodId || `m-${index + 1}`}
                    </span>
                    {!isReadOnly && methodsArray.fields.length > 1 ? (
                      <button
                        type="button"
                        aria-label={`Supprimer la méthode ${index + 1}`}
                        onClick={() => methodsArray.remove(index)}
                        className="text-text-muted hover:text-status-red-fg"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor={`plan-method-name-${index}`}
                        className="mb-1 block text-xs font-medium text-text-primary"
                      >
                        Nom de la méthode *
                      </label>
                      <input
                        id={`plan-method-name-${index}`}
                        type="text"
                        aria-invalid={Boolean(nameErr)}
                        aria-describedby={nameErr ? `plan-method-name-error-${index}` : undefined}
                        {...register(`pedagogicalMethods.${index}.name`)}
                        className={inputClasses}
                      />
                      {nameErr ? (
                        <p id={`plan-method-name-error-${index}`} className={errorTextClasses}>
                          {nameErr}
                        </p>
                      ) : null}
                    </div>
                    <div>
                      <label
                        htmlFor={`plan-method-rationale-${index}`}
                        className="mb-1 block text-xs font-medium text-text-primary"
                      >
                        Justification pédagogique *
                      </label>
                      <input
                        id={`plan-method-rationale-${index}`}
                        type="text"
                        aria-invalid={Boolean(ratErr)}
                        aria-describedby={
                          ratErr ? `plan-method-rationale-error-${index}` : undefined
                        }
                        {...register(`pedagogicalMethods.${index}.rationale`)}
                        className={inputClasses}
                      />
                      {ratErr ? (
                        <p id={`plan-method-rationale-error-${index}`} className={errorTextClasses}>
                          {ratErr}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </fieldset>

        {/* Section 5: Timed Activities */}
        <fieldset disabled={isReadOnly} className="space-y-3 border-t border-border pt-5">
          <legend className="text-sm font-semibold text-text-primary">
            5. Déroulé et activités chronométrées ({activitiesArray.fields.length})
          </legend>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-xs tabular-nums ${
                durationDelta === 0
                  ? "border-border bg-surface-secondary text-text-primary"
                  : "border-status-red-border bg-status-red-light text-status-red-fg"
              }`}
            >
              <Clock className="h-3 w-3" aria-hidden="true" />
              <span>
                Total : {totalActivityMinutes} / {watchedPlannedMinutes} min
              </span>
            </span>

            {!isReadOnly ? (
              <button
                type="button"
                onClick={() =>
                  activitiesArray.append({
                    order: activitiesArray.fields.length + 1,
                    title: "",
                    phase: "guided_practice",
                    durationMinutes: 15,
                    description: "",
                    methodId: watchedMethods[0]?.methodId ?? "m-1",
                    instructorRole: "",
                    learnerActivity: "",
                    competencyCodes: [],
                    resourceIds: [],
                  })
                }
                className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-text-primary hover:bg-surface-secondary"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ajouter une activité</span>
              </button>
            ) : null}
          </div>

          <div className="space-y-3">
            {activitiesArray.fields.map((field, index) => {
              const actErr = errors.activities?.[index];
              const actCompetencies = watchedActivities[index]?.competencyCodes ?? [];
              const actResources = watchedActivities[index]?.resourceIds ?? [];

              return (
                <div
                  key={field.id}
                  className="rounded-md border border-border bg-surface p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-text-secondary">
                      Activité #{index + 1}
                    </span>
                    {!isReadOnly && activitiesArray.fields.length > 1 ? (
                      <button
                        type="button"
                        aria-label={`Supprimer l'activité ${index + 1}`}
                        onClick={() => activitiesArray.remove(index)}
                        className="text-text-muted hover:text-status-red-fg"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor={`plan-act-title-${index}`}
                        className="mb-1 block text-xs font-medium text-text-primary"
                      >
                        Titre de l&apos;activité *
                      </label>
                      <input
                        id={`plan-act-title-${index}`}
                        type="text"
                        aria-invalid={Boolean(actErr?.title)}
                        aria-describedby={
                          actErr?.title ? `plan-act-title-error-${index}` : undefined
                        }
                        {...register(`activities.${index}.title`)}
                        className={inputClasses}
                      />
                      {actErr?.title?.message ? (
                        <p id={`plan-act-title-error-${index}`} className={errorTextClasses}>
                          {actErr.title.message}
                        </p>
                      ) : null}
                    </div>
                    <div>
                      <label
                        htmlFor={`plan-act-duration-${index}`}
                        className="mb-1 block text-xs font-medium text-text-primary"
                      >
                        Durée (min) *
                      </label>
                      <input
                        id={`plan-act-duration-${index}`}
                        type="number"
                        min={1}
                        max={600}
                        step={1}
                        aria-invalid={Boolean(actErr?.durationMinutes)}
                        aria-describedby={
                          actErr?.durationMinutes ? `plan-act-duration-error-${index}` : undefined
                        }
                        {...register(`activities.${index}.durationMinutes`, {
                          valueAsNumber: true,
                        })}
                        className={`${inputClasses} tabular-nums`}
                      />
                      {actErr?.durationMinutes?.message ? (
                        <p id={`plan-act-duration-error-${index}`} className={errorTextClasses}>
                          {actErr.durationMinutes.message}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor={`plan-act-phase-${index}`}
                        className="mb-1 block text-xs font-medium text-text-primary"
                      >
                        Phase *
                      </label>
                      <select
                        id={`plan-act-phase-${index}`}
                        {...register(`activities.${index}.phase`)}
                        className={inputClasses}
                      >
                        {PLAN_ACTIVITY_PHASES.map((phase) => (
                          <option key={phase} value={phase}>
                            {ACTIVITY_PHASE_LABELS[phase]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor={`plan-act-method-${index}`}
                        className="mb-1 block text-xs font-medium text-text-primary"
                      >
                        Méthode associée *
                      </label>
                      <select
                        id={`plan-act-method-${index}`}
                        {...register(`activities.${index}.methodId`)}
                        className={inputClasses}
                      >
                        {watchedMethods.map((method, mIdx) => (
                          <option
                            key={`${method?.methodId ?? mIdx}`}
                            value={method?.methodId ?? `m-${mIdx + 1}`}
                          >
                            {method?.methodId ?? `m-${mIdx + 1}`} — {method?.name || "Méthode"}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor={`plan-act-desc-${index}`}
                      className="mb-1 block text-xs font-medium text-text-primary"
                    >
                      Description de l&apos;activité *
                    </label>
                    <textarea
                      id={`plan-act-desc-${index}`}
                      rows={2}
                      aria-invalid={Boolean(actErr?.description)}
                      aria-describedby={
                        actErr?.description ? `plan-act-desc-error-${index}` : undefined
                      }
                      {...register(`activities.${index}.description`)}
                      className={textareaClasses}
                    />
                    {actErr?.description?.message ? (
                      <p id={`plan-act-desc-error-${index}`} className={errorTextClasses}>
                        {actErr.description.message}
                      </p>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor={`plan-act-instructor-${index}`}
                        className="mb-1 block text-xs font-medium text-text-primary"
                      >
                        Rôle du Formateur *
                      </label>
                      <input
                        id={`plan-act-instructor-${index}`}
                        type="text"
                        aria-invalid={Boolean(actErr?.instructorRole)}
                        aria-describedby={
                          actErr?.instructorRole ? `plan-act-instructor-error-${index}` : undefined
                        }
                        {...register(`activities.${index}.instructorRole`)}
                        className={inputClasses}
                      />
                      {actErr?.instructorRole?.message ? (
                        <p id={`plan-act-instructor-error-${index}`} className={errorTextClasses}>
                          {actErr.instructorRole.message}
                        </p>
                      ) : null}
                    </div>
                    <div>
                      <label
                        htmlFor={`plan-act-learner-${index}`}
                        className="mb-1 block text-xs font-medium text-text-primary"
                      >
                        Activité de l&apos;Apprenant *
                      </label>
                      <input
                        id={`plan-act-learner-${index}`}
                        type="text"
                        aria-invalid={Boolean(actErr?.learnerActivity)}
                        aria-describedby={
                          actErr?.learnerActivity ? `plan-act-learner-error-${index}` : undefined
                        }
                        {...register(`activities.${index}.learnerActivity`)}
                        className={inputClasses}
                      />
                      {actErr?.learnerActivity?.message ? (
                        <p id={`plan-act-learner-error-${index}`} className={errorTextClasses}>
                          {actErr.learnerActivity.message}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  {/* Per-activity competencyCodes & resourceIds */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pt-1">
                    {planningBaseline.officialCompetencies.length > 0 ? (
                      <div className="space-y-1">
                        <span className="block text-[11px] font-medium text-text-secondary">
                          Compétences mobilisées
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {planningBaseline.officialCompetencies.map((comp) => (
                            <label
                              key={`${field.id}-comp-${comp.code}`}
                              className="inline-flex items-center gap-1 rounded-sm border border-border bg-surface-secondary/40 px-2 py-0.5 font-mono text-[11px] text-text-primary cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={actCompetencies.includes(comp.code)}
                                onChange={() =>
                                  toggleActivityTag(index, "competencyCodes", comp.code)
                                }
                                className="h-3 w-3 rounded border-border text-primary-cobalt"
                              />
                              <span>{comp.code}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {watchedResources.length > 0 ? (
                      <div className="space-y-1">
                        <span className="block text-[11px] font-medium text-text-secondary">
                          Ressources utilisées
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {watchedResources.map((res, rIdx) => {
                            const resId = res?.resourceId ?? `r-${rIdx + 1}`;
                            return (
                              <label
                                key={`${field.id}-res-${resId}`}
                                className="inline-flex items-center gap-1 rounded-sm border border-border bg-surface-secondary/40 px-2 py-0.5 font-mono text-[11px] text-text-primary cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={actResources.includes(resId)}
                                  onChange={() => toggleActivityTag(index, "resourceIds", resId)}
                                  className="h-3 w-3 rounded border-border text-primary-cobalt"
                                />
                                <span>
                                  {resId}
                                  {res?.name ? ` (${res.name})` : ""}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </fieldset>

        {/* Section 6: Resources */}
        <fieldset disabled={isReadOnly} className="space-y-3 border-t border-border pt-5">
          <legend className="text-sm font-semibold text-text-primary">
            6. Ressources et contraintes matérielles ({resourcesArray.fields.length})
          </legend>

          {!isReadOnly ? (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() =>
                  resourcesArray.append({
                    resourceId: nextPrefixedId(
                      "r",
                      watchedResources.map((r) => r?.resourceId),
                    ),
                    name: "",
                    category: "equipment",
                    requirementLevel: "mandatory",
                    quantityOrSpec: null,
                    constraintNote: null,
                  })
                }
                className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-text-primary hover:bg-surface-secondary"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ajouter une ressource</span>
              </button>
            </div>
          ) : null}

          {resourcesArray.fields.length === 0 ? (
            <p className="text-xs text-text-muted">Aucune ressource renseignée.</p>
          ) : (
            <div className="space-y-3">
              {resourcesArray.fields.map((field, index) => {
                const resErr = errors.resources?.[index];
                return (
                  <div
                    key={field.id}
                    className="rounded-md border border-border bg-surface p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-text-secondary">
                        {watchedResources[index]?.resourceId || `r-${index + 1}`}
                      </span>
                      {!isReadOnly ? (
                        <button
                          type="button"
                          aria-label={`Supprimer la ressource ${index + 1}`}
                          onClick={() => resourcesArray.remove(index)}
                          className="text-text-muted hover:text-status-red-fg"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label
                          htmlFor={`plan-res-name-${index}`}
                          className="mb-1 block text-xs font-medium text-text-primary"
                        >
                          Nom *
                        </label>
                        <input
                          id={`plan-res-name-${index}`}
                          type="text"
                          aria-invalid={Boolean(resErr?.name)}
                          aria-describedby={
                            resErr?.name ? `plan-res-name-error-${index}` : undefined
                          }
                          {...register(`resources.${index}.name`)}
                          className={inputClasses}
                        />
                        {resErr?.name?.message ? (
                          <p id={`plan-res-name-error-${index}`} className={errorTextClasses}>
                            {resErr.name.message}
                          </p>
                        ) : null}
                      </div>
                      <div>
                        <label
                          htmlFor={`plan-res-cat-${index}`}
                          className="mb-1 block text-xs font-medium text-text-primary"
                        >
                          Catégorie
                        </label>
                        <select
                          id={`plan-res-cat-${index}`}
                          {...register(`resources.${index}.category`)}
                          className={inputClasses}
                        >
                          {PLAN_RESOURCE_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {RESOURCE_CATEGORY_LABELS[cat]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor={`plan-res-req-${index}`}
                          className="mb-1 block text-xs font-medium text-text-primary"
                        >
                          Exigence
                        </label>
                        <select
                          id={`plan-res-req-${index}`}
                          {...register(`resources.${index}.requirementLevel`)}
                          className={inputClasses}
                        >
                          {PLAN_RESOURCE_REQUIREMENT_LEVELS.map((lvl) => (
                            <option key={lvl} value={lvl}>
                              {RESOURCE_REQUIREMENT_LABELS[lvl]}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor={`plan-res-qty-${index}`}
                          className="mb-1 block text-xs font-medium text-text-primary"
                        >
                          Quantité / spécification (optionnel)
                        </label>
                        <input
                          id={`plan-res-qty-${index}`}
                          type="text"
                          placeholder="Ex. : 1 par binôme"
                          aria-invalid={Boolean(resErr?.quantityOrSpec)}
                          aria-describedby={
                            resErr?.quantityOrSpec ? `plan-res-qty-error-${index}` : undefined
                          }
                          {...register(`resources.${index}.quantityOrSpec`, {
                            setValueAs: (v: string | null) =>
                              typeof v === "string" && v.trim() === "" ? null : v,
                          })}
                          className={inputClasses}
                        />
                        {resErr?.quantityOrSpec?.message ? (
                          <p id={`plan-res-qty-error-${index}`} className={errorTextClasses}>
                            {resErr.quantityOrSpec.message}
                          </p>
                        ) : null}
                      </div>
                      <div>
                        <label
                          htmlFor={`plan-res-note-${index}`}
                          className="mb-1 block text-xs font-medium text-text-primary"
                        >
                          Note de contrainte (optionnel)
                        </label>
                        <input
                          id={`plan-res-note-${index}`}
                          type="text"
                          placeholder="Ex. : Vérifier l'étalonnage avant séance"
                          aria-invalid={Boolean(resErr?.constraintNote)}
                          aria-describedby={
                            resErr?.constraintNote ? `plan-res-note-error-${index}` : undefined
                          }
                          {...register(`resources.${index}.constraintNote`, {
                            setValueAs: (v: string | null) =>
                              typeof v === "string" && v.trim() === "" ? null : v,
                          })}
                          className={inputClasses}
                        />
                        {resErr?.constraintNote?.message ? (
                          <p id={`plan-res-note-error-${index}`} className={errorTextClasses}>
                            {resErr.constraintNote.message}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </fieldset>

        {/* Section 7: Safety Instructions */}
        <fieldset disabled={isReadOnly} className="space-y-2 border-t border-border pt-5">
          <legend className="text-sm font-semibold text-text-primary">
            7. Consignes de sécurité ({watchedSafety.length})
          </legend>
          {watchedSafety.length > 0 ? (
            <ul className="space-y-1.5">
              {watchedSafety.map((item, idx) => (
                <li
                  key={`safety-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface-secondary/35 px-3 py-1.5 text-xs"
                >
                  <span className="text-text-primary">{item}</span>
                  {!isReadOnly ? (
                    <button
                      type="button"
                      aria-label={`Retirer la consigne ${idx + 1}`}
                      onClick={() => {
                        const next = watchedSafety.filter((_, i) => i !== idx);
                        setValue("safetyInstructions", next, {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                      }}
                      className="text-text-muted hover:text-status-red-fg"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-text-muted">Aucune consigne de sécurité renseignée.</p>
          )}
          {!isReadOnly ? (
            <div className="flex items-center gap-2">
              <input
                type="text"
                aria-label="Nouvelle consigne de sécurité"
                value={newSafetyInstruction}
                onChange={(event) => setNewSafetyInstruction(event.target.value)}
                placeholder="Ex. : Couper l'alimentation secteur avant toute intervention."
                className={inputClasses}
              />
              <button
                type="button"
                disabled={newSafetyInstruction.trim().length < 3}
                onClick={() => {
                  const trimmed = newSafetyInstruction.trim();
                  if (trimmed.length < 3) return;
                  setValue("safetyInstructions", [...watchedSafety, trimmed], {
                    shouldDirty: true,
                    shouldValidate: true,
                  });
                  setNewSafetyInstruction("");
                }}
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ajouter</span>
              </button>
            </div>
          ) : null}
        </fieldset>

        {/* Section 8: Assessment Approach */}
        <fieldset disabled={isReadOnly} className="space-y-3 border-t border-border pt-5">
          <legend className="text-sm font-semibold text-text-primary">
            8. Approche d&apos;évaluation formative
          </legend>

          <div>
            <label
              htmlFor="plan-assessment-summary"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Résumé de l&apos;évaluation *
            </label>
            <textarea
              id="plan-assessment-summary"
              rows={2}
              aria-invalid={Boolean(errors.assessmentApproach?.summary)}
              aria-describedby={
                errors.assessmentApproach?.summary ? "plan-assessment-summary-error" : undefined
              }
              {...register("assessmentApproach.summary")}
              className={textareaClasses}
            />
            {errors.assessmentApproach?.summary?.message ? (
              <p id="plan-assessment-summary-error" className={errorTextClasses}>
                {errors.assessmentApproach.summary.message}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-text-primary">
              Modalités d&apos;évaluation *
            </span>
            <div className="flex flex-wrap gap-2">
              {PLAN_ASSESSMENT_METHODS.map((method) => {
                const checked = watchedAssessmentMethods.includes(method);
                return (
                  <label
                    key={method}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-secondary/35 px-2.5 py-1.5 text-xs cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleAssessmentMethod(method)}
                      className="h-3.5 w-3.5 rounded border-border text-primary-cobalt"
                    />
                    <span>{ASSESSMENT_METHOD_LABELS[method]}</span>
                  </label>
                );
              })}
            </div>
            {errors.assessmentApproach?.methods?.message ? (
              <p className={errorTextClasses}>{errors.assessmentApproach.methods.message}</p>
            ) : null}
          </div>

          {planningBaseline.officialEvaluationCriteria.length > 0 ? (
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-text-primary">
                Critères officiels du Guide d&apos;Évaluation
              </span>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {planningBaseline.officialEvaluationCriteria.map((criterion) => {
                  const checked = watchedAssessmentCriteria.includes(criterion.code);
                  return (
                    <label
                      key={criterion.baselineRef}
                      className="flex items-start gap-2 rounded-md border border-border bg-surface-secondary/30 p-2 text-xs cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          toggleStringInField(
                            "assessmentApproach.evaluationCriteriaCodes",
                            criterion.code,
                          )
                        }
                        className="mt-0.5 h-3.5 w-3.5 rounded border-border text-primary-cobalt"
                      />
                      <span>
                        <span className="font-mono font-semibold text-text-primary">
                          [{criterion.code}]
                        </span>{" "}
                        <span className="text-text-secondary">{criterion.description}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="space-y-2">
            <span className="block text-xs font-medium text-text-primary">
              Preuves observables attendues * ({watchedObservableEvidence.length})
            </span>
            <ul className="space-y-1.5">
              {watchedObservableEvidence.map((item, idx) => {
                const evErr = errors.assessmentApproach?.observableEvidence?.[idx]?.message;
                return (
                  <li key={`ev-${idx}`} className="space-y-1">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        aria-label={`Preuve observable ${idx + 1}`}
                        aria-invalid={Boolean(evErr)}
                        aria-describedby={evErr ? `plan-ev-error-${idx}` : undefined}
                        value={item}
                        onChange={(event) => {
                          const next = [...watchedObservableEvidence];
                          next[idx] = event.target.value;
                          setValue("assessmentApproach.observableEvidence", next, {
                            shouldDirty: true,
                            shouldValidate: true,
                          });
                        }}
                        className={inputClasses}
                      />
                      {!isReadOnly && watchedObservableEvidence.length > 1 ? (
                        <button
                          type="button"
                          aria-label={`Supprimer la preuve observable ${idx + 1}`}
                          onClick={() => {
                            const next = watchedObservableEvidence.filter((_, i) => i !== idx);
                            setValue("assessmentApproach.observableEvidence", next, {
                              shouldDirty: true,
                              shouldValidate: true,
                            });
                          }}
                          className="text-text-muted hover:text-status-red-fg"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                    {evErr ? (
                      <p id={`plan-ev-error-${idx}`} className={errorTextClasses}>
                        {evErr}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {errors.assessmentApproach?.observableEvidence?.root?.message ? (
              <p className={errorTextClasses}>
                {errors.assessmentApproach.observableEvidence.root.message}
              </p>
            ) : null}
            {!isReadOnly ? (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  aria-label="Ajouter une preuve observable"
                  value={newEvidenceItem}
                  onChange={(event) => setNewEvidenceItem(event.target.value)}
                  placeholder="Ex. : Compte rendu de diagnostic validé."
                  className={inputClasses}
                />
                <button
                  type="button"
                  disabled={newEvidenceItem.trim().length < 5}
                  onClick={() => {
                    const trimmed = newEvidenceItem.trim();
                    if (trimmed.length < 5) return;
                    setValue(
                      "assessmentApproach.observableEvidence",
                      [...watchedObservableEvidence, trimmed],
                      { shouldDirty: true, shouldValidate: true },
                    );
                    setNewEvidenceItem("");
                  }}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Ajouter</span>
                </button>
              </div>
            ) : null}
          </div>

          <label
            htmlFor="plan-requires-eval-guide"
            className="flex items-start gap-2 rounded-md border border-border bg-surface-secondary/35 p-3 text-xs cursor-pointer"
          >
            <input
              id="plan-requires-eval-guide"
              type="checkbox"
              {...register("assessmentApproach.requiresEvaluationGuideReview")}
              className="mt-0.5 h-4 w-4 rounded border-border text-primary-cobalt focus:ring-2 focus:ring-primary-cobalt"
            />
            <span className="space-y-0.5">
              <span className="block font-medium text-text-primary">
                Revue du Guide d&apos;Évaluation requise pour cette séance
              </span>
              <span className="block text-text-muted">
                Signale que les critères ou modalités d&apos;évaluation doivent être vérifiés au
                regard du Guide d&apos;Évaluation officiel.
              </span>
            </span>
          </label>
        </fieldset>

        {/* Submit bar */}
        {!isReadOnly ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <span className="text-xs text-text-muted">
              La validation déterministe serveur (durées, compétences, classification) s&apos;exécute
              à chaque enregistrement.
            </span>
            <button
              type="submit"
              disabled={isSubmitting || saveMutation.isPending}
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-primary-cobalt-fg shadow-xs transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>
                {saveMutation.isPending
                  ? "Enregistrement…"
                  : mode === "create_blank"
                    ? "Créer le brouillon manuel"
                    : "Enregistrer les modifications"}
              </span>
            </button>
          </div>
        ) : null}
      </form>
    </section>
  );
}
