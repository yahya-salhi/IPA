import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Clock,
  FilePlus2,
  Pencil,
  RotateCcw,
  Send,
  XCircle,
} from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SessionTemplateVersionSummary } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import {
  clonePlanVersion,
  fetchPlanVersionDetail,
  fetchSessionTemplateDetail,
  revalidatePlanVersion,
  sessionTemplateKeys,
  submitPlanVersionForReview,
} from "../../api/session-templates";
import {
  fetchAiRunDetail,
  fetchAiStatus,
  fetchSubjectRetrievalStatus,
  retryAiRun,
} from "../ai-runs/ai-runs-api";
import { aiRunsKeys } from "../ai-runs/ai-runs-keys";
import { AiRunStatusBadge, DISABLE_REASON_LABELS } from "../ai-runs/AiStatusBadges";
import { fetchReReviewFlags } from "../curriculum/curriculum-api";
import { curriculumKeys } from "../curriculum/curriculum-keys";
import { ApprovePlanDialog } from "./ApprovePlanDialog";
import { ArchivePlanDialog } from "./ArchivePlanDialog";
import { EditSessionTemplateDialog } from "./EditSessionTemplateDialog";
import { GeneratePlanDialog } from "./GeneratePlanDialog";
import { PedagogicalPlanEditor } from "./PedagogicalPlanEditor";
import { PlanAiProvenanceDrawer } from "./PlanAiProvenanceDrawer";
import { PlanValidationPanel } from "./PlanValidationPanel";
import { PlanVersionCompareDialog } from "./PlanVersionCompareDialog";
import { PlanVersionHistoryPanel } from "./PlanVersionHistoryPanel";
import { PlanVersionSidebar } from "./PlanVersionSidebar";
import { RejectPlanDialog } from "./RejectPlanDialog";
import { TemplateReReviewBanner } from "./TemplateReReviewBanner";
import {
  CURRICULUM_VERSION_STATUS_LABELS,
  DELIVERY_TYPE_LABELS,
  SOURCE_INDEX_STATUS_LABELS,
  formatDurationMinutes,
  resolveSelectedVersionId,
} from "./plan-view-model";

type ActiveDialog =
  | { kind: "none" }
  | { kind: "edit_metadata" }
  | { kind: "generate"; parentVersionId?: string }
  | { kind: "approve" }
  | { kind: "reject" }
  | { kind: "archive" }
  | { kind: "compare" };

/**
 * Pedagogical Plan Studio (`/formateur/sessions/:sessionId`, ADR-10 §2.3–§2.10 & S5-D3).
 * - Responsive 2-column layout (main canonical plan editor/viewer + right Layer B/A/version rail).
 * - 3-tab strip per `07-ui-rules.md` §1 (Course/Plan active; TP & Assessment genuinely disabled with Ticket 10–11 note).
 * - URL `?versionId=` sync with Back/Forward history and deterministic fallback on invalid/inaccessible values.
 * - Active-only async AI run polling (`GET /api/ai/runs/:runId`) preserving unsaved editor drafts.
 */
export function SessionPlanStudioPage() {
  const { sessionId = "" } = useParams<{ sessionId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const [isBlankManualMode, setIsBlankManualMode] = useState(false);
  const [activeDialog, setActiveDialog] = useState<ActiveDialog>({ kind: "none" });
  const [trackedRunId, setTrackedRunId] = useState<string | null>(null);
  const [editorReloadNonce, setEditorReloadNonce] = useState(0);
  const [tier1Errors, setTier1Errors] = useState<string[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showProvenanceDrawer, setShowProvenanceDrawer] = useState(true);
  const settledRunKeyRef = useRef<string | null>(null);

  const detailQuery = useQuery({
    queryKey: sessionTemplateKeys.detail(sessionId),
    queryFn: () => fetchSessionTemplateDetail(sessionId),
    enabled: sessionId !== "",
    retry: false,
  });

  const detail = detailQuery.data ?? null;
  const template = detail?.template ?? null;
  const planningBaseline = detail?.planningBaseline ?? null;
  const versions = useMemo(() => detail?.versions ?? [], [detail?.versions]);
  const subjectId = template?.subjectId ?? "";

  const aiStatusQuery = useQuery({
    queryKey: aiRunsKeys.status(),
    queryFn: fetchAiStatus,
  });

  const retrievalStatusQuery = useQuery({
    queryKey: aiRunsKeys.retrievalStatus(subjectId),
    queryFn: () => fetchSubjectRetrievalStatus(subjectId),
    enabled: subjectId !== "",
    retry: false,
  });

  const reReviewFlagsQuery = useQuery({
    queryKey: curriculumKeys.reReviewFlags(subjectId),
    queryFn: () => fetchReReviewFlags(subjectId),
    enabled: subjectId !== "",
  });

  // S5-D3 URL `?versionId=` resolution with fallback: approved -> latest open -> latest version -> null
  const requestedVersionId = searchParams.get("versionId");
  const resolvedVersionId = useMemo(
    () => resolveSelectedVersionId(versions, requestedVersionId),
    [versions, requestedVersionId],
  );

  // Normalize missing, invalid, or inaccessible `?versionId=` with `replace: true` so Back/Forward stays clean.
  useEffect(() => {
    if (!detail || versions.length === 0 || !resolvedVersionId) return;
    if (!requestedVersionId || !versions.some((v) => v.id === requestedVersionId)) {
      setSearchParams({ versionId: resolvedVersionId }, { replace: true });
    }
  }, [detail, versions, requestedVersionId, resolvedVersionId, setSearchParams]);

  // Latch pre-existing template.activeRun into trackedRunId so completion/failure + Relancer stay visible
  // after refetch clears template.activeRun (ADR-10 §2.8).
  const activeRunIdFromTemplate = template?.activeRun?.runId ?? null;
  useEffect(() => {
    if (activeRunIdFromTemplate && trackedRunId === null) {
      setTrackedRunId(activeRunIdFromTemplate);
    }
  }, [activeRunIdFromTemplate, trackedRunId]);

  const activeVersionId = isBlankManualMode ? null : resolvedVersionId;

  const versionDetailQuery = useQuery({
    queryKey: sessionTemplateKeys.version(sessionId, activeVersionId ?? ""),
    queryFn: () => fetchPlanVersionDetail(sessionId, activeVersionId!),
    enabled: Boolean(sessionId && activeVersionId && !isBlankManualMode),
    retry: false,
  });

  const activeVersion = versionDetailQuery.data ?? null;

  // Active AI run polling (active-only TanStack Query v5 refetchInterval)
  const effectiveRunId = trackedRunId ?? template?.activeRun?.runId ?? null;
  const runQuery = useQuery({
    queryKey: aiRunsKeys.detail(effectiveRunId ?? ""),
    queryFn: () => fetchAiRunDetail(effectiveRunId!),
    enabled: Boolean(effectiveRunId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "queued" || status === "running" ? 2000 : false;
    },
  });

  const polledRun = runQuery.data ?? null;
  const isRunActive =
    polledRun?.status === "queued" ||
    polledRun?.status === "running" ||
    (template?.activeRun !== null && polledRun === null);

  // When a polled run reaches terminal state, refresh template & version list without touching unsaved editor state.
  useEffect(() => {
    if (!polledRun) return;
    const isTerminal =
      polledRun.status === "succeeded" ||
      polledRun.status === "needs_review" ||
      polledRun.status === "failed";
    if (!isTerminal) return;
    const settlementKey = `${polledRun.id}:e${polledRun.retryEpoch}:${polledRun.status}`;
    if (settledRunKeyRef.current === settlementKey) return;
    settledRunKeyRef.current = settlementKey;
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.detail(sessionId) }),
      queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.versions(sessionId) }),
      queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.all }),
    ]);
  }, [polledRun, queryClient, sessionId]);

  const selectVersion = useCallback(
    (versionId: string) => {
      setIsBlankManualMode(false);
      setActionError(null);
      setTier1Errors([]);
      setSearchParams({ versionId });
    },
    [setSearchParams],
  );

  const reloadActiveVersion = useCallback(async () => {
    if (!activeVersionId) return;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.detail(sessionId) }),
      queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.versions(sessionId) }),
      queryClient.invalidateQueries({
        queryKey: sessionTemplateKeys.version(sessionId, activeVersionId),
      }),
    ]);
    setEditorReloadNonce((prev) => prev + 1);
  }, [activeVersionId, queryClient, sessionId]);

  const cloneMutation = useMutation({
    mutationFn: (source: SessionTemplateVersionSummary) =>
      clonePlanVersion(sessionId, source.id, { expectedSourceRevisionId: source.revisionId }),
    onSuccess: async (cloned) => {
      setActionError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.all }),
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.detail(sessionId) }),
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.versions(sessionId) }),
      ]);
      selectVersion(cloned.id);
    },
    onError: (error) => {
      setActionError(
        error instanceof ApiError
          ? error.message
          : "Impossible de cloner cette version du plan pédagogique.",
      );
    },
  });

  const submitReviewMutation = useMutation({
    mutationFn: () => {
      if (!activeVersion) throw new Error("Aucune version active.");
      return submitPlanVersionForReview(sessionId, activeVersion.id, {
        expectedRevisionId: activeVersion.revisionId,
      });
    },
    onSuccess: async (updated) => {
      setActionError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.detail(sessionId) }),
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.versions(sessionId) }),
        queryClient.invalidateQueries({
          queryKey: sessionTemplateKeys.version(sessionId, updated.id),
        }),
        queryClient.invalidateQueries({
          queryKey: sessionTemplateKeys.versionHistory(sessionId, updated.id),
        }),
      ]);
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.code === "CONFLICT") {
        await reloadActiveVersion();
      }
      setActionError(
        error instanceof ApiError
          ? error.message
          : "Impossible de soumettre ce plan en révision.",
      );
    },
  });

  const revalidateMutation = useMutation({
    mutationFn: () => {
      if (!activeVersion) throw new Error("Aucune version active.");
      return revalidatePlanVersion(sessionId, activeVersion.id, {
        expectedRevisionId: activeVersion.revisionId,
      });
    },
    onSuccess: async (updated) => {
      setActionError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.detail(sessionId) }),
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.versions(sessionId) }),
        queryClient.invalidateQueries({
          queryKey: sessionTemplateKeys.version(sessionId, updated.id),
        }),
        queryClient.invalidateQueries({
          queryKey: sessionTemplateKeys.versionHistory(sessionId, updated.id),
        }),
      ]);
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.code === "CONFLICT") {
        await reloadActiveVersion();
      }
      setActionError(
        error instanceof ApiError
          ? error.message
          : "Impossible de réévaluer cette version du plan.",
      );
    },
  });

  const retryRunMutation = useMutation({
    mutationFn: (runId: string) => retryAiRun(runId),
    onSuccess: async (retried) => {
      setActionError(null);
      settledRunKeyRef.current = null;
      setTrackedRunId(retried.runId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: aiRunsKeys.detail(retried.runId) }),
        queryClient.invalidateQueries({ queryKey: sessionTemplateKeys.detail(sessionId) }),
      ]);
    },
    onError: (error) => {
      setActionError(
        error instanceof ApiError
          ? error.message
          : "Impossible de relancer cette exécution IA.",
      );
    },
  });

  const isCurriculumApproved = template?.curriculumVersionStatus === "approved";
  const effectiveAiEnabled = aiStatusQuery.data?.killSwitch.effectiveEnabled ?? false;
  const aiDisableReasons = aiStatusQuery.data?.killSwitch.disableReasons ?? [];
  const retrievalStatus = retrievalStatusQuery.data?.status ?? null;
  const isIndexUnready = retrievalStatus !== null && retrievalStatus !== "indexed";

  const canGenerateAi =
    isCurriculumApproved && effectiveAiEnabled && !isIndexUnready && !isRunActive;

  const aiDisabledReason = !isCurriculumApproved
    ? "Génération IA indisponible sur une version de curriculum remplacée."
    : !effectiveAiEnabled
      ? "IA désactivée (interrupteur IA) — la rédaction manuelle, le clonage et l'approbation restent disponibles."
      : isIndexUnready
        ? `Index documentaire non prêt (${SOURCE_INDEX_STATUS_LABELS[retrievalStatus]}) — la rédaction manuelle reste disponible.`
        : isRunActive
          ? "Une génération IA est déjà en cours pour cette séance."
          : null;

  const cloneSourceVersionNumber = useMemo(() => {
    if (!activeVersion?.parentVersionId) return null;
    const parent = versions.find((v) => v.id === activeVersion.parentVersionId);
    return parent?.versionNumber ?? null;
  }, [activeVersion, versions]);

  const canRetireActive =
    activeVersion !== null &&
    (activeVersion.status === "draft" || activeVersion.status === "in_review");
  const canApproveActive =
    isCurriculumApproved &&
    activeVersion !== null &&
    (activeVersion.status === "draft" || activeVersion.status === "in_review");
  const canSubmitReviewActive =
    isCurriculumApproved && activeVersion !== null && activeVersion.status === "draft";
  const canRevalidateActive =
    isCurriculumApproved &&
    activeVersion !== null &&
    (activeVersion.status === "draft" || activeVersion.status === "in_review");

  const approvalBlockedReason =
    activeVersion && !activeVersion.validationReport.canApprove
      ? `Approbation bloquée : ${activeVersion.validationReport.blockingCount} erreur(s) bloquante(s) de niveau 2 à corriger.`
      : !isCurriculumApproved
        ? "Approbation indisponible : la version de curriculum épinglée est remplacée."
        : null;

  const provenanceIntegrityError =
    versionDetailQuery.isError &&
    versionDetailQuery.error instanceof ApiError &&
    versionDetailQuery.error.status === 500
      ? versionDetailQuery.error.message
      : null;

  if (detailQuery.isPending) {
    return (
      <div className="rounded-lg border border-border bg-surface p-8 text-center text-sm text-text-secondary">
        Chargement du Studio de plan pédagogique…
      </div>
    );
  }

  if (detailQuery.isError || !detail || !template || !planningBaseline) {
    return (
      <div className="space-y-4">
        <nav
          aria-label="Fil d'Ariane"
          className="flex items-center gap-2 text-xs text-text-muted"
        >
          <Link to="/formateur/dashboard" className="hover:text-text-secondary">
            Accueil
          </Link>
          <span aria-hidden="true">›</span>
          <Link to="/formateur/sessions" className="hover:text-text-secondary">
            Planificateur de Séances
          </Link>
          <span aria-hidden="true">›</span>
          <span className="text-text-secondary">Séance indisponible</span>
        </nav>

        <div
          role="alert"
          className="rounded-lg border border-status-red-border bg-status-red-light p-5 text-sm text-status-red-fg space-y-3"
        >
          <p className="font-semibold">
            {detailQuery.error instanceof ApiError
              ? detailQuery.error.message
              : "Impossible d'ouvrir ce modèle de séance."}
          </p>
          <Link
            to="/formateur/sessions"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Retour au Planificateur de Séances</span>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Breadcrumb + Studio Header */}
      <header className="border-b border-border pb-4 space-y-4">
        <nav
          aria-label="Fil d'Ariane"
          className="flex items-center gap-2 text-xs text-text-muted"
        >
          <Link to="/formateur/dashboard" className="hover:text-text-secondary">
            Accueil
          </Link>
          <span aria-hidden="true">›</span>
          <Link to="/formateur/sessions" className="hover:text-text-secondary">
            Planificateur de Séances
          </Link>
          <span aria-hidden="true">›</span>
          <span className="font-mono text-text-secondary">{template.code}</span>
        </nav>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-sm border border-border bg-surface-secondary px-2 py-0.5 font-mono text-xs font-semibold text-text-primary">
                {template.code}
              </span>
              <h1 className="text-2xl font-semibold tracking-tight text-text-primary">
                {template.title}
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
              <span className="font-mono">
                Curriculum v{template.curriculumVersionNumber} (
                {CURRICULUM_VERSION_STATUS_LABELS[template.curriculumVersionStatus]})
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">
                {planningBaseline.moduleCode} › {template.sequenceCode}
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Clock className="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
                {formatDurationMinutes(template.plannedMinutes)} ({template.plannedMinutes} min)
              </span>
              <span aria-hidden="true">·</span>
              <span>{DELIVERY_TYPE_LABELS[template.deliveryType]}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!isCurriculumApproved}
              onClick={() => setActiveDialog({ kind: "edit_metadata" })}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Modifier la séance</span>
            </button>

            <Link
              to="/formateur/sessions"
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Planificateur</span>
            </Link>
          </div>
        </div>

        {/* S5-D3 & 07-ui-rules.md §1: Three-tab strip (TP & Assessment genuinely non-interactive, zero stub routes) */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div role="tablist" aria-label="Ateliers de la séance" className="flex flex-wrap gap-2">
            <button
              type="button"
              role="tab"
              aria-selected="true"
              className="inline-flex h-9 items-center gap-2 rounded-md border border-primary-cobalt bg-primary-cobalt px-3.5 text-xs font-medium text-primary-cobalt-fg shadow-xs"
            >
              <span>Plan pédagogique &amp; Cours</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected="false"
              aria-disabled="true"
              disabled
              title="Atelier TP disponible dans les tickets 10–11"
              className="inline-flex h-9 cursor-not-allowed items-center gap-1.5 rounded-md border border-border bg-surface-secondary/70 px-3.5 text-xs font-medium text-text-muted opacity-70"
            >
              <span>Atelier TP</span>
              <span className="rounded-sm border border-border bg-surface px-1.5 py-0.5 text-[10px]">
                Tickets 10–11
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected="false"
              aria-disabled="true"
              disabled
              title="Centre d'Évaluation disponible dans les tickets 10–11"
              className="inline-flex h-9 cursor-not-allowed items-center gap-1.5 rounded-md border border-border bg-surface-secondary/70 px-3.5 text-xs font-medium text-text-muted opacity-70"
            >
              <span>Centre d&apos;Évaluation</span>
              <span className="rounded-sm border border-border bg-surface px-1.5 py-0.5 text-[10px]">
                Tickets 10–11
              </span>
            </button>
          </div>
          <p className="text-[11px] text-text-muted">
            L&apos;Atelier TP et le Centre d&apos;Évaluation seront activés dans les tickets 10–11.
          </p>
        </div>
      </header>

      {/* Curriculum superseded banner */}
      {!isCurriculumApproved ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-status-yellow-border bg-status-yellow-light/60 px-4 py-3 text-xs text-status-yellow-fg"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            Cette séance est épinglée sur la version remplacée{" "}
            <strong className="font-mono">v{template.curriculumVersionNumber}</strong>.
            L&apos;édition, le clonage, la génération IA et l&apos;approbation sont désactivés ;
            vous pouvez uniquement consulter l&apos;historique ou retirer (rejeter / archiver) des
            brouillons ouverts.
          </p>
        </div>
      ) : null}

      {/* Pending template re-review banner (filtered to this template) */}
      {reReviewFlagsQuery.isError ? (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-4 py-3 text-xs text-status-red-fg"
        >
          {reReviewFlagsQuery.error instanceof ApiError
            ? reReviewFlagsQuery.error.message
            : "Impossible de charger les signalements de révision pour cette séance."}
        </div>
      ) : reReviewFlagsQuery.data ? (
        <TemplateReReviewBanner
          subjectId={template.subjectId}
          flags={reReviewFlagsQuery.data}
          sessionTemplateId={template.id}
        />
      ) : null}

      {/* Async AI run polling / failure / retry banner */}
      {polledRun ? (
        <div
          role={polledRun.status === "failed" ? "alert" : "status"}
          aria-live="polite"
          className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-xs ${
            polledRun.status === "failed"
              ? "border-status-red-border bg-status-red-light text-status-red-fg"
              : "border-border bg-surface-secondary/50 text-text-primary"
          }`}
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <Bot className="h-4 w-4 shrink-0" aria-hidden="true" />
            <AiRunStatusBadge status={polledRun.status} />
            <span>
              {polledRun.status === "queued" || polledRun.status === "running"
                ? `Génération IA en cours (époque e${polledRun.retryEpoch})… Vous pouvez continuer à consulter les versions existantes.`
                : polledRun.status === "failed"
                  ? (polledRun.errorMessage ?? "La génération IA a échoué.")
                  : "Génération IA terminée. Le nouveau brouillon est disponible dans la liste des versions."}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {polledRun.status === "failed" ? (
              <button
                type="button"
                disabled={!effectiveAiEnabled || retryRunMutation.isPending}
                onClick={() => retryRunMutation.mutate(polledRun.id)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-primary-cobalt-fg hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{retryRunMutation.isPending ? "Relance…" : "Relancer"}</span>
              </button>
            ) : null}
            {polledRun.status !== "queued" && polledRun.status !== "running" ? (
              <button
                type="button"
                onClick={() => setTrackedRunId(null)}
                className="h-8 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-text-primary hover:bg-surface-secondary"
              >
                Fermer
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Global AI Kill Switch & index-readiness notices with direct recovery links (manual workflows stay 100% operational) */}
      {aiStatusQuery.data && !effectiveAiEnabled ? (
        <div
          role="status"
          className="rounded-lg border border-status-yellow-border bg-status-yellow-light/50 px-4 py-3 text-xs text-status-yellow-fg space-y-1"
        >
          <p className="font-semibold">
            Génération IA actuellement désactivée — modes manuels pleinement opérationnels
          </p>
          <p className="text-text-secondary">
            {aiDisableReasons.map((r) => DISABLE_REASON_LABELS[r]).join(" · ") ||
              "L'interrupteur IA est désactivé."}{" "}
            La création manuelle, le clonage, l&apos;édition de brouillon, la réévaluation et
            l&apos;approbation fonctionnent normalement.{" "}
            <Link to="/formateur/settings" className="font-medium text-primary-cobalt underline">
              Ouvrir les paramètres IA
            </Link>
            .
          </p>
        </div>
      ) : null}

      {isIndexUnready && isCurriculumApproved ? (
        <div
          role="status"
          className="rounded-lg border border-status-yellow-border bg-status-yellow-light/50 px-4 py-3 text-xs text-status-yellow-fg space-y-1"
        >
          <p className="font-semibold">
            Index documentaire non prêt ({SOURCE_INDEX_STATUS_LABELS[retrievalStatus]}) — rédaction
            manuelle disponible
          </p>
          <p className="text-text-secondary">
            Indexez les documents approuvés de la matière avant de lancer une génération IA.{" "}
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

      {actionError ? (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-4 py-3 text-xs text-status-red-fg"
        >
          {actionError}
        </div>
      ) : null}

      {/* Responsive Two-Column Studio Workspace (ADR-10 §2.3) */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Main Column: Lifecycle action strip + Canonical Plan Editor/Viewer */}
        <div className="space-y-4 xl:col-span-8 min-w-0">
          {/* Lifecycle action toolbar for active persisted version */}
          {!isBlankManualMode && activeVersion ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-4 shadow-xs">
              <div className="space-y-0.5 text-xs">
                <p className="font-semibold text-text-primary">
                  Actions sur la version v{activeVersion.versionNumber}
                </p>
                {approvalBlockedReason && (canApproveActive || activeVersion.status === "draft") ? (
                  <p className="text-status-red-fg">{approvalBlockedReason}</p>
                ) : (
                  <p className="text-text-muted">
                    Toute approbation applique les vérifications déterministes serveur en temps réel.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canSubmitReviewActive ? (
                  <button
                    type="button"
                    disabled={
                      !activeVersion.validationReport.canApprove || submitReviewMutation.isPending
                    }
                    onClick={() => submitReviewMutation.mutate()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {submitReviewMutation.isPending ? "Soumission…" : "Soumettre en révision"}
                    </span>
                  </button>
                ) : null}

                {canApproveActive ? (
                  <button
                    type="button"
                    disabled={!activeVersion.validationReport.canApprove}
                    onClick={() => setActiveDialog({ kind: "approve" })}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary-cobalt px-4 text-xs font-medium text-primary-cobalt-fg shadow-xs transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Valider le plan</span>
                  </button>
                ) : null}

                {canRetireActive ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setActiveDialog({ kind: "reject" })}
                      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-status-red-border bg-surface px-3 text-xs font-medium text-status-red-fg transition-colors hover:bg-status-red-light"
                    >
                      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Rejeter</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveDialog({ kind: "archive" })}
                      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-secondary"
                    >
                      <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Archiver</span>
                    </button>
                  </>
                ) : null}

                {activeVersion.aiRunProvenance !== null ? (
                  <button
                    type="button"
                    onClick={() => setShowProvenanceDrawer((prev) => !prev)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                  >
                    <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{showProvenanceDrawer ? "Masquer provenance IA" : "Voir provenance IA"}</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Editor / Blank Manual Shell / Empty State / Integrity Error */}
          {isBlankManualMode ? (
            <PedagogicalPlanEditor
              key={`blank-${template.id}`}
              mode="create_blank"
              sessionId={template.id}
              template={template}
              planningBaseline={planningBaseline}
              version={null}
              cloneSourceVersionNumber={null}
              onNavigateToVersion={selectVersion}
              onSavedVersion={(saved) => {
                setIsBlankManualMode(false);
                selectVersion(saved.id);
              }}
              onReloadFromServer={reloadActiveVersion}
              onCancelBlank={() => setIsBlankManualMode(false)}
              onTier1Errors={setTier1Errors}
            />
          ) : versions.length === 0 ? (
            <div className="rounded-lg border border-border bg-surface p-8 text-center space-y-4">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-secondary text-text-muted">
                <FilePlus2 className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-text-primary">
                  Aucun plan pédagogique enregistré pour cette séance
                </h2>
                <p className="mx-auto max-w-lg text-xs text-text-secondary">
                  Rédigez un plan complet manuellement ou lancez une génération assistée par IA
                  ancrée sur le référentiel officiel approuvé.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  disabled={!isCurriculumApproved}
                  onClick={() => setIsBlankManualMode(true)}
                  className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-surface px-4 text-sm font-medium text-text-primary hover:bg-surface-secondary disabled:opacity-50"
                >
                  <FilePlus2 className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
                  <span>Nouveau plan manuel</span>
                </button>
                <button
                  type="button"
                  disabled={!canGenerateAi}
                  onClick={() => setActiveDialog({ kind: "generate" })}
                  className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-primary-cobalt-fg shadow-xs hover:bg-primary-cobalt-hover disabled:opacity-50"
                >
                  <Bot className="h-4 w-4" aria-hidden="true" />
                  <span>Générer un plan par IA</span>
                </button>
              </div>
            </div>
          ) : versionDetailQuery.isPending ? (
            <div className="rounded-lg border border-border bg-surface p-8 text-center text-sm text-text-secondary">
              Chargement du plan pédagogique…
            </div>
          ) : versionDetailQuery.isError ? (
            <div
              role="alert"
              className="rounded-lg border border-status-red-border bg-status-red-light p-5 text-sm text-status-red-fg space-y-2"
            >
              <p className="font-semibold">Impossible de charger cette version du plan</p>
              <p className="text-xs">
                {versionDetailQuery.error instanceof ApiError
                  ? versionDetailQuery.error.message
                  : "Erreur inattendue lors de la lecture de la version."}
              </p>
            </div>
          ) : activeVersion ? (
            <PedagogicalPlanEditor
              key={`${activeVersion.id}-${editorReloadNonce}`}
              mode="version"
              sessionId={template.id}
              template={template}
              planningBaseline={planningBaseline}
              version={activeVersion}
              cloneSourceVersionNumber={cloneSourceVersionNumber}
              onNavigateToVersion={selectVersion}
              onSavedVersion={() => undefined}
              onReloadFromServer={reloadActiveVersion}
              onTier1Errors={setTier1Errors}
            />
          ) : null}
        </div>

        {/* Right Review Rail: Layer B Validation, Layer A Provenance, Version Sidebar, Audit History */}
        <aside aria-label="Panneau de révision, validation et versions" className="space-y-4 xl:col-span-4 min-w-0">
          {/* Layer B Validation Panel */}
          {!isBlankManualMode && activeVersion ? (
            <PlanValidationPanel
              version={activeVersion}
              planningBaseline={planningBaseline}
              canRevalidate={canRevalidateActive}
              isRevalidating={revalidateMutation.isPending}
              revalidateError={
                revalidateMutation.error instanceof ApiError
                  ? revalidateMutation.error.message
                  : null
              }
              onRevalidate={() => revalidateMutation.mutate()}
              tier1Errors={tier1Errors}
            />
          ) : null}

          {/* Layer A Read-Only AI Provenance Drawer (strictly when aiRunProvenance !== null OR fail-closed integrity error) */}
          {!isBlankManualMode &&
          ((activeVersion?.aiRunProvenance !== null &&
            activeVersion?.aiRunProvenance !== undefined &&
            showProvenanceDrawer) ||
            provenanceIntegrityError !== null) ? (
            <PlanAiProvenanceDrawer
              provenance={activeVersion?.aiRunProvenance ?? null}
              integrityError={provenanceIntegrityError}
              onClose={
                provenanceIntegrityError ? undefined : () => setShowProvenanceDrawer(false)
              }
            />
          ) : null}

          {/* Version list & creation/cloning/compare triggers */}
          <PlanVersionSidebar
            versions={versions}
            selectedVersionId={activeVersionId}
            isBlankManualMode={isBlankManualMode}
            canCreateVersion={isCurriculumApproved}
            canGenerateAi={canGenerateAi}
            aiDisabledReason={aiDisabledReason}
            isCloning={cloneMutation.isPending}
            onSelectVersion={selectVersion}
            onStartBlankManual={() => {
              setActionError(null);
              setTier1Errors([]);
              setIsBlankManualMode(true);
            }}
            onOpenGenerateDialog={(parentVersionId) =>
              setActiveDialog({ kind: "generate", parentVersionId })
            }
            onCloneVersion={(source) => cloneMutation.mutate(source)}
            onOpenCompareDialog={() => setActiveDialog({ kind: "compare" })}
          />

          {/* On-demand audit history timeline */}
          {!isBlankManualMode && activeVersion ? (
            <PlanVersionHistoryPanel
              key={activeVersion.id}
              sessionId={template.id}
              versionId={activeVersion.id}
              versionNumber={activeVersion.versionNumber}
              aiRunId={activeVersion.aiRunId}
            />
          ) : null}
        </aside>
      </div>

      {/* Modal Dialogs (mounted conditionally while open) */}
      {activeDialog.kind === "edit_metadata" ? (
        <EditSessionTemplateDialog
          key={template.id}
          template={template}
          onClose={() => setActiveDialog({ kind: "none" })}
        />
      ) : null}

      {activeDialog.kind === "generate" ? (
        <GeneratePlanDialog
          key={`gen-${template.id}`}
          template={template}
          versions={versions}
          initialParentVersionId={activeDialog.parentVersionId}
          effectiveAiEnabled={effectiveAiEnabled}
          aiDisableReasons={aiDisableReasons}
          retrievalStatus={retrievalStatus}
          hasActiveRun={isRunActive}
          onClose={() => setActiveDialog({ kind: "none" })}
          onEnqueued={(run) => {
            settledRunKeyRef.current = null;
            setTrackedRunId(run.runId);
          }}
        />
      ) : null}

      {activeDialog.kind === "approve" && activeVersion ? (
        <ApprovePlanDialog
          key={`approve-${activeVersion.id}`}
          sessionId={template.id}
          version={activeVersion}
          currentApprovedVersionId={template.currentApprovedVersionId}
          onClose={() => setActiveDialog({ kind: "none" })}
          onApproved={() => setActionError(null)}
          onStaleReload={reloadActiveVersion}
        />
      ) : null}

      {activeDialog.kind === "reject" && activeVersion ? (
        <RejectPlanDialog
          key={`reject-${activeVersion.id}`}
          sessionId={template.id}
          version={activeVersion}
          onClose={() => setActiveDialog({ kind: "none" })}
          onRejected={() => setActionError(null)}
          onStaleReload={reloadActiveVersion}
        />
      ) : null}

      {activeDialog.kind === "archive" && activeVersion ? (
        <ArchivePlanDialog
          key={`archive-${activeVersion.id}`}
          sessionId={template.id}
          version={activeVersion}
          onClose={() => setActiveDialog({ kind: "none" })}
          onArchived={() => setActionError(null)}
          onStaleReload={reloadActiveVersion}
        />
      ) : null}

      {activeDialog.kind === "compare" && versions.length >= 2 ? (
        <PlanVersionCompareDialog
          key={`compare-${template.id}`}
          sessionId={template.id}
          versions={versions}
          initialRightId={activeVersionId ?? undefined}
          onClose={() => setActiveDialog({ kind: "none" })}
        />
      ) : null}
    </div>
  );
}
