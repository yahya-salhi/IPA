import { useState } from "react";
import { ArrowLeft, BookOpen, Check, GitCompare, Layers, Plus, ShieldCheck } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type { CurriculumVersionSummaryDto, SourceCategory } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { fetchSubjects } from "../subjects/subject-api";
import { subjectKeys } from "../subjects/subject-keys";
import { ApprovalStep } from "./ApprovalStep";
import {
  applyCurriculumCorrection,
  approveCurriculumVersion,
  extractSubjectCurriculum,
  fetchCurriculumVersion,
  fetchSubjectSources,
  fetchSubjectVersions,
  replaceSourceDocument,
  resolveCurriculumIssue,
  uploadSubjectSource,
} from "./curriculum-api";
import { curriculumKeys } from "./curriculum-keys";
import { CurriculumReviewStep } from "./CurriculumReviewStep";
import { EnrichmentWorkspace } from "./EnrichmentWorkspace";
import { ExtractionStep } from "./ExtractionStep";
import { VersionStatusBadge } from "./ProvenanceBadge";
import { SourceUploadStep } from "./SourceUploadStep";
import { VersionHistoryCompareWorkspace } from "./VersionHistoryCompareWorkspace";

type StudioWorkspace = "officiel" | "enrichissement" | "historique";
type StudioStep = "importer" | "analyser" | "reviser" | "approuver";

const STEPS_LIST: ReadonlyArray<{
  id: StudioStep;
  number: number;
  label: string;
  desc: string;
}> = [
  { id: "importer", number: 1, label: "Importer", desc: "les sources" },
  { id: "analyser", number: 2, label: "Analyser", desc: "l'extraction" },
  { id: "reviser", number: 3, label: "Réviser", desc: "et corriger" },
  { id: "approuver", number: 4, label: "Approuver", desc: "le référentiel" },
];

const VERSION_STATUS_LABEL: Record<CurriculumVersionSummaryDto["status"], string> = {
  draft: "Brouillon",
  approved: "Approuvée",
  superseded: "Remplacée",
};

function parseWorkspaceTab(raw: string | null): StudioWorkspace {
  if (raw === "enrichissement" || raw === "historique") {
    return raw;
  }
  return "officiel";
}

export function CurriculumStudioPage() {
  const { subjectId: routeSubjectId, versionId: routeVersionId } = useParams<{
    subjectId?: string;
    versionId?: string;
  }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const [stepSelection, setStepSelection] = useState<{
    subjectId: string;
    step: StudioStep;
  } | null>(null);
  const [uploadingCategory, setUploadingCategory] = useState<SourceCategory | null>(null);
  const [highlightedAmendmentId, setHighlightedAmendmentId] = useState<string | null>(null);

  const activeWorkspace = parseWorkspaceTab(searchParams.get("tab"));

  // Server-authoritative resolution when opened via /formateur/curriculum/:versionId deep link.
  const deepLinkVersionQuery = useQuery({
    queryKey: curriculumKeys.version(routeVersionId ?? ""),
    queryFn: () => fetchCurriculumVersion(routeVersionId!),
    enabled: Boolean(routeVersionId),
    retry: false,
  });

  const subjectsQuery = useQuery({
    queryKey: subjectKeys.list(),
    queryFn: () => fetchSubjects(),
  });

  const subjects = subjectsQuery.data ?? [];
  const resolvedSubjectId =
    routeSubjectId ?? deepLinkVersionQuery.data?.proposal.subjectId ?? undefined;
  const activeSubject = resolvedSubjectId
    ? subjects.find((subject) => subject.id === resolvedSubjectId)
    : (subjects.find((subject) => subject.status === "active") ?? subjects[0]);
  const activeSubjectId = activeSubject?.id ?? "";

  const sourcesQuery = useQuery({
    queryKey: curriculumKeys.sources(activeSubjectId),
    queryFn: () => fetchSubjectSources(activeSubjectId),
    enabled: activeSubjectId !== "",
  });

  const versionsQuery = useQuery({
    queryKey: curriculumKeys.versions(activeSubjectId),
    queryFn: () => fetchSubjectVersions(activeSubjectId),
    enabled: activeSubjectId !== "",
  });

  const versions = versionsQuery.data ?? [];
  const requestedVersionId = routeVersionId ?? searchParams.get("versionId");
  const selectedSummary =
    versions.find((version) => version.id === requestedVersionId) ?? versions[0];
  const activeVersionId = routeVersionId ?? selectedSummary?.id ?? "";

  const versionDetailQuery = useQuery({
    queryKey: curriculumKeys.version(activeVersionId),
    queryFn: () => fetchCurriculumVersion(activeVersionId),
    enabled: activeVersionId !== "" && !routeVersionId,
  });

  const uploadMutation = useMutation({
    mutationFn: (input: { file: File; category: SourceCategory; existingSourceId?: string }) => {
      setUploadingCategory(input.category);
      return input.existingSourceId
        ? replaceSourceDocument(input.existingSourceId, {
            file: input.file,
            category: input.category,
          })
        : uploadSubjectSource(activeSubjectId, {
            file: input.file,
            category: input.category,
          });
    },
    onSuccess: async (doc) => {
      setUploadingCategory(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: curriculumKeys.sources(activeSubjectId) }),
        queryClient.invalidateQueries({ queryKey: curriculumKeys.sourceVersions(doc.id) }),
        queryClient.invalidateQueries({ queryKey: curriculumKeys.versions(activeSubjectId) }),
        activeVersionId
          ? queryClient.invalidateQueries({ queryKey: curriculumKeys.version(activeVersionId) })
          : Promise.resolve(),
      ]);
    },
    onSettled: () => {
      setUploadingCategory(null);
    },
  });

  const extractMutation = useMutation({
    mutationFn: () => extractSubjectCurriculum(activeSubjectId),
    onSuccess: async (extracted) => {
      queryClient.setQueryData(curriculumKeys.version(extracted.versionId), extracted);
      if (routeVersionId) {
        void navigate(`/formateur/curriculum/${extracted.versionId}`, { replace: true });
      } else {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.set("versionId", extracted.versionId);
            return next;
          },
          { replace: true },
        );
      }
      await queryClient.invalidateQueries({ queryKey: curriculumKeys.versions(activeSubjectId) });
      setStepSelection({ subjectId: activeSubjectId, step: "reviser" });
    },
  });

  const correctionMutation = useMutation({
    mutationFn: ({ fieldPath, value }: { fieldPath: string; value: string | number }) =>
      applyCurriculumCorrection(activeVersionId, { fieldPath, value }),
    onMutate: () => {
      resolveMutation.reset();
    },
    onSuccess: async (updated) => {
      queryClient.setQueryData(curriculumKeys.version(updated.versionId), updated);
      await queryClient.invalidateQueries({ queryKey: curriculumKeys.versions(activeSubjectId) });
    },
  });

  const resolveMutation = useMutation({
    mutationFn: ({ issueId, decision }: { issueId: string; decision: string }) =>
      resolveCurriculumIssue(issueId, decision),
    onMutate: () => {
      correctionMutation.reset();
    },
    onSuccess: async () => {
      if (activeVersionId) {
        await queryClient.invalidateQueries({
          queryKey: curriculumKeys.version(activeVersionId),
        });
      }
    },
  });

  const approveMutation = useMutation({
    mutationFn: (note?: string) => approveCurriculumVersion(activeVersionId, note),
    onSuccess: async () => {
      const priorApprovedId = versions.find(
        (v) => v.status === "approved" && v.id !== activeVersionId,
      )?.id;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: curriculumKeys.subject(activeSubjectId) }),
        queryClient.invalidateQueries({ queryKey: curriculumKeys.version(activeVersionId) }),
        priorApprovedId
          ? queryClient.invalidateQueries({ queryKey: curriculumKeys.version(priorApprovedId) })
          : Promise.resolve(),
      ]);
    },
  });

  // Deep-link loading / authorization failure gates (backend is authoritative; never leak existence).
  if (routeVersionId && deepLinkVersionQuery.isPending) {
    return (
      <section className="rounded-lg border border-border bg-surface p-8 text-sm text-text-secondary shadow-sm">
        Chargement de la version de curriculum…
      </section>
    );
  }

  if (routeVersionId && deepLinkVersionQuery.error) {
    const isForbidden =
      deepLinkVersionQuery.error instanceof ApiError &&
      (deepLinkVersionQuery.error.status === 403 || deepLinkVersionQuery.error.status === 404);
    const message =
      deepLinkVersionQuery.error instanceof ApiError
        ? deepLinkVersionQuery.error.message
        : "Impossible d'accéder à cette version de curriculum.";
    return (
      <section
        role="alert"
        className="rounded-lg border border-status-red-border bg-status-red-light p-8 shadow-sm space-y-3"
      >
        <h1 className="text-2xl font-semibold tracking-tight text-status-red-fg">
          {isForbidden ? "Version inaccessible ou introuvable" : "Erreur de chargement"}
        </h1>
        <p className="text-sm text-status-red-fg">{message}</p>
        <Link
          to="/formateur/subjects"
          className="inline-flex h-9 items-center rounded-md border border-border bg-surface px-4 text-sm font-medium text-text-primary hover:bg-surface-secondary"
        >
          Retour aux matières
        </Link>
      </section>
    );
  }

  if (subjectsQuery.isPending) {
    return (
      <section className="rounded-lg border border-border bg-surface p-8 text-sm text-text-secondary shadow-sm">
        Chargement des matières…
      </section>
    );
  }

  if (subjectsQuery.error) {
    const message =
      subjectsQuery.error instanceof ApiError
        ? subjectsQuery.error.message
        : "Impossible de charger les matières. Réessayez.";
    return (
      <section className="rounded-lg border border-status-red-border bg-status-red-light p-8 shadow-sm">
        <h1 className="text-2xl font-semibold tracking-tight text-status-red-fg">
          Erreur de chargement
        </h1>
        <p className="mt-2 text-sm text-status-red-fg">{message}</p>
        <button
          type="button"
          onClick={() => {
            void subjectsQuery.refetch();
          }}
          className="mt-4 h-9 rounded-md border border-status-red-border bg-surface px-4 text-sm font-medium text-status-red-fg transition-colors hover:bg-surface-secondary"
        >
          Réessayer
        </button>
      </section>
    );
  }

  if (subjects.length === 0) {
    return (
      <section className="rounded-lg border border-border bg-surface p-8 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-secondary text-text-muted">
          <BookOpen className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-2xl font-semibold tracking-tight text-text-primary">
          Aucune matière disponible
        </h1>
        <p className="mx-auto mt-1 max-w-md text-sm text-text-secondary">
          Créez d'abord une matière (code, public cible et durée prévue) avant d'importer et
          d'approuver son curriculum officiel.
        </p>
        <div className="mt-6">
          <Link
            to="/formateur/subjects/new"
            className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Créer une matière</span>
          </Link>
        </div>
      </section>
    );
  }

  if ((routeSubjectId || routeVersionId) && !activeSubject) {
    return (
      <section
        role="alert"
        className="rounded-lg border border-status-red-border bg-status-red-light p-8 shadow-sm"
      >
        <h1 className="text-2xl font-semibold tracking-tight text-status-red-fg">
          Matière introuvable
        </h1>
        <p className="mt-2 text-sm text-status-red-fg">
          Cette matière n'existe pas ou vous n'y avez pas accès.
        </p>
        <Link
          to="/formateur/subjects"
          className="mt-4 inline-flex h-9 items-center rounded-md border border-border bg-surface px-4 text-sm font-medium text-text-primary hover:bg-surface-secondary"
        >
          Retour aux matières
        </Link>
      </section>
    );
  }

  if (!activeSubject) {
    return null;
  }

  const sources = sourcesQuery.data ?? [];
  const extraction = routeVersionId ? deepLinkVersionQuery.data : versionDetailQuery.data;
  const activeVersionMeta = extraction?.version ?? selectedSummary;
  const previousApproved =
    versions.find((v) => v.status === "approved" && v.id !== activeVersionId) ?? null;

  const defaultStep: StudioStep = activeVersionId
    ? activeVersionMeta?.status === "approved"
      ? "approuver"
      : "reviser"
    : "importer";
  const currentStep =
    stepSelection && stepSelection.subjectId === activeSubjectId ? stepSelection.step : defaultStep;

  function setStepOverride(step: StudioStep) {
    setStepSelection({ subjectId: activeSubjectId, step });
  }

  function switchWorkspace(workspace: StudioWorkspace, focusAmendmentId?: string) {
    setHighlightedAmendmentId(focusAmendmentId ?? null);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (workspace === "officiel") {
          next.delete("tab");
        } else {
          next.set("tab", workspace);
        }
        return next;
      },
      { replace: false },
    );
  }

  function selectVersion(versionId: string) {
    correctionMutation.reset();
    resolveMutation.reset();
    approveMutation.reset();
    if (routeVersionId) {
      const tabQuery = activeWorkspace !== "officiel" ? `?tab=${activeWorkspace}` : "";
      void navigate(`/formateur/curriculum/${versionId}${tabQuery}`);
    } else {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("versionId", versionId);
          return next;
        },
        { replace: true },
      );
    }
    setStepSelection({ subjectId: activeSubjectId, step: "reviser" });
  }

  const initialLoadError = sourcesQuery.error ?? versionsQuery.error ?? versionDetailQuery.error;

  return (
    <div className="space-y-6">
      <nav
        aria-label="Fil d’Ariane"
        className="flex flex-wrap items-center gap-2 text-xs text-text-muted"
      >
        <Link to="/formateur/dashboard" className="transition-colors hover:text-text-secondary">
          Accueil
        </Link>
        <span aria-hidden="true">›</span>
        <Link to="/formateur/subjects" className="transition-colors hover:text-text-secondary">
          Matières
        </Link>
        <span aria-hidden="true">›</span>
        <span className="text-text-secondary">Studio Curriculum — {activeSubject.code}</span>
      </nav>

      {/* Workspace Header */}
      <header className="flex flex-col gap-4 border-b border-border pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <Link
            to="/formateur/subjects"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-secondary"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Matières</span>
          </Link>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-text-primary">
              Curriculum Studio — {activeSubject.name}
            </h1>
            <p className="mt-1 text-xs text-text-secondary">
              <span className="font-mono">{activeSubject.code}</span>
              {activeSubject.moduleNumber ? (
                <>
                  {" "}
                  ·{" "}
                  <span className="inline-flex items-center rounded-sm border border-primary-cobalt-border bg-primary-cobalt-light px-1.5 py-0.5 font-mono text-primary-cobalt">
                    Module N° {activeSubject.moduleNumber}
                  </span>
                </>
              ) : null}{" "}
              · Public cible : {activeSubject.targetAudience} · Durée prévue Formateur (non
              officielle) :{" "}
              <strong className="text-text-primary">{activeSubject.plannedHours} h</strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!routeSubjectId && !routeVersionId && subjects.length > 1 ? (
            <div className="flex items-center gap-1.5">
              <label
                htmlFor="studio-subject-select"
                className="text-xs font-medium text-text-muted"
              >
                Matière :
              </label>
              <select
                id="studio-subject-select"
                value={activeSubject.id}
                onChange={(event) => {
                  void navigate(`/formateur/subjects/${event.target.value}/curriculum`);
                }}
                className="h-9 rounded-md border border-border bg-surface px-2.5 text-xs text-text-primary outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
              >
                {subjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.code} — {subject.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {versions.length > 0 ? (
            <div className="flex items-center gap-1.5">
              <label
                htmlFor="studio-version-select"
                className="text-xs font-medium text-text-muted"
              >
                Historique :
              </label>
              <select
                id="studio-version-select"
                value={activeVersionId}
                onChange={(event) => selectVersion(event.target.value)}
                className="h-9 rounded-md border border-border bg-surface px-2.5 text-xs text-text-primary outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
              >
                {versions.map((version) => (
                  <option key={version.id} value={version.id}>
                    v{version.versionNumber} · {VERSION_STATUS_LABEL[version.status]}
                    {version.staleRevision && version.status === "draft" ? " (obsolète)" : ""}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {activeVersionMeta ? (
            <VersionStatusBadge version={activeVersionMeta} />
          ) : (
            <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-muted">
              Aucune version extraite
            </span>
          )}
        </div>
      </header>

      {/* Three Distinct Studio Workspaces (spec4 §3.5) */}
      <nav
        aria-label="Espaces du Studio Curriculum"
        role="tablist"
        className="flex flex-wrap items-center gap-2 border-b border-border pb-3"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeWorkspace === "officiel"}
          onClick={() => switchWorkspace("officiel")}
          className={`inline-flex h-9 items-center gap-2 rounded-md border px-3.5 text-xs font-medium transition-colors ${
            activeWorkspace === "officiel"
              ? "border-primary-cobalt bg-primary-cobalt text-white shadow-xs"
              : "border-border bg-surface text-text-secondary hover:bg-surface-secondary hover:text-text-primary"
          }`}
        >
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          <span>Référentiel officiel</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeWorkspace === "enrichissement"}
          onClick={() => switchWorkspace("enrichissement")}
          className={`inline-flex h-9 items-center gap-2 rounded-md border px-3.5 text-xs font-medium transition-colors ${
            activeWorkspace === "enrichissement"
              ? "border-primary-cobalt bg-primary-cobalt text-white shadow-xs"
              : "border-border bg-surface text-text-secondary hover:bg-surface-secondary hover:text-text-primary"
          }`}
        >
          <Layers className="h-4 w-4" aria-hidden="true" />
          <span>Enrichissement pédagogique</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeWorkspace === "historique"}
          onClick={() => switchWorkspace("historique")}
          className={`inline-flex h-9 items-center gap-2 rounded-md border px-3.5 text-xs font-medium transition-colors ${
            activeWorkspace === "historique"
              ? "border-primary-cobalt bg-primary-cobalt text-white shadow-xs"
              : "border-border bg-surface text-text-secondary hover:bg-surface-secondary hover:text-text-primary"
          }`}
        >
          <GitCompare className="h-4 w-4" aria-hidden="true" />
          <span>Historique & Comparaison</span>
        </button>
      </nav>

      {initialLoadError ? (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-4 py-3 text-sm text-status-red-fg"
        >
          {initialLoadError instanceof ApiError
            ? initialLoadError.message
            : "Impossible de charger les données du curriculum pour cette matière."}
        </div>
      ) : null}

      {/* Workspace 1: Référentiel officiel */}
      {activeWorkspace === "officiel" ? (
        <div className="space-y-6">
          <section
            aria-label="Étapes du Studio Curriculum"
            className="rounded-lg border border-border bg-surface p-4 shadow-xs"
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
              {STEPS_LIST.map((step, index) => {
                const currentIndex = STEPS_LIST.findIndex((item) => item.id === currentStep);
                const isCurrent = currentStep === step.id;
                const isPassed = currentIndex > index || activeVersionMeta?.status === "approved";
                const requiresExtraction =
                  (step.id === "reviser" || step.id === "approuver") && !extraction;

                return (
                  <div key={step.id} className="flex min-w-0 items-center">
                    {index > 0 ? (
                      <span
                        aria-hidden="true"
                        className={`mr-2 hidden h-px flex-1 border-t sm:block ${
                          isPassed ? "border-primary-cobalt" : "border-border"
                        }`}
                      />
                    ) : null}
                    <button
                      type="button"
                      disabled={requiresExtraction}
                      aria-current={isCurrent ? "step" : undefined}
                      onClick={() => setStepOverride(step.id)}
                      className={`flex min-w-0 flex-1 items-center gap-2 rounded-md p-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                        isCurrent ? "bg-primary-cobalt-light" : "hover:bg-surface-secondary"
                      }`}
                    >
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                          isCurrent
                            ? "bg-primary-cobalt text-white shadow-xs"
                            : isPassed
                              ? "border border-primary-cobalt-border bg-primary-cobalt-light text-primary-cobalt"
                              : "border border-border bg-surface-secondary text-text-muted"
                        }`}
                      >
                        {isPassed ? <Check className="h-4 w-4" aria-hidden="true" /> : step.number}
                      </span>
                      <span className="min-w-0">
                        <span
                          className={`block truncate text-xs font-semibold ${
                            isCurrent ? "text-primary-cobalt" : "text-text-primary"
                          }`}
                        >
                          {step.number}. {step.label}
                        </span>
                        <span className="block truncate text-xs text-text-muted">{step.desc}</span>
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          {currentStep === "importer" ? (
            <SourceUploadStep
              sources={sources}
              versions={versions}
              isUploading={uploadMutation.isPending}
              uploadingCategory={uploadingCategory}
              uploadError={uploadMutation.error}
              onUpload={(input) => {
                uploadMutation.mutate(input);
              }}
              onProceedToExtract={() => setStepOverride("analyser")}
            />
          ) : null}

          {currentStep === "analyser" ? (
            <ExtractionStep
              sources={sources}
              subjectPlannedHours={activeSubject.plannedHours}
              extraction={extraction}
              isExtracting={extractMutation.isPending}
              extractError={extractMutation.error}
              onBackToUpload={() => setStepOverride("importer")}
              onRunExtraction={() => {
                extractMutation.mutate();
              }}
              onProceedToReview={() => setStepOverride("reviser")}
            />
          ) : null}

          {currentStep === "reviser" && extraction ? (
            <CurriculumReviewStep
              key={extraction.versionId}
              subjectPlannedHours={activeSubject.plannedHours}
              sources={sources}
              extraction={extraction}
              isBusy={correctionMutation.isPending || resolveMutation.isPending}
              mutationError={correctionMutation.error ?? resolveMutation.error}
              onApplyCorrection={async (fieldPath, value) => {
                await correctionMutation.mutateAsync({ fieldPath, value });
              }}
              onResolveIssue={async (issueId, decision) => {
                await resolveMutation.mutateAsync({ issueId, decision });
              }}
              onGoToSources={() => setStepOverride("importer")}
              onGoToExtract={() => setStepOverride("analyser")}
              onGoToApprove={() => setStepOverride("approuver")}
            />
          ) : null}

          {currentStep === "reviser" && !extraction && versionDetailQuery.isPending ? (
            <section className="rounded-lg border border-border bg-surface p-8 text-sm text-text-secondary shadow-xs">
              Chargement de la révision du curriculum…
            </section>
          ) : null}

          {currentStep === "approuver" && extraction ? (
            <ApprovalStep
              key={extraction.versionId}
              subjectId={activeSubjectId}
              previousApproved={previousApproved}
              subjectPlannedHours={activeSubject.plannedHours}
              sources={sources}
              extraction={extraction}
              isApproving={approveMutation.isPending}
              approveError={approveMutation.error}
              onBackToReview={() => setStepOverride("reviser")}
              onBackToExtract={() => setStepOverride("analyser")}
              onApprove={async (note) => {
                await approveMutation.mutateAsync(note);
              }}
            />
          ) : null}
        </div>
      ) : null}

      {/* Workspace 2: Enrichissement pédagogique (Formateur) */}
      {activeWorkspace === "enrichissement" ? (
        <EnrichmentWorkspace
          subjectId={activeSubjectId}
          versions={versions}
          highlightedAmendmentId={highlightedAmendmentId}
        />
      ) : null}

      {/* Workspace 3: Historique & Comparaison */}
      {activeWorkspace === "historique" ? (
        <VersionHistoryCompareWorkspace
          subjectId={activeSubjectId}
          versions={versions}
          activeVersionId={activeVersionId}
          onNavigateToAmendment={(amendmentId) => switchWorkspace("enrichissement", amendmentId)}
        />
      ) : null}
    </div>
  );
}
