import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, CalendarDays, FolderTree, Plus } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { SessionTemplateSummary } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { fetchSessionTemplates, sessionTemplateKeys } from "../../api/session-templates";
import {
  fetchCurriculumVersionHierarchy,
  fetchReReviewFlags,
  fetchSubjectVersions,
} from "../curriculum/curriculum-api";
import { curriculumKeys } from "../curriculum/curriculum-keys";
import { fetchSubjects } from "../subjects/subject-api";
import { subjectKeys } from "../subjects/subject-keys";
import { CreateSessionTemplateDialog } from "./CreateSessionTemplateDialog";
import { EditSessionTemplateDialog } from "./EditSessionTemplateDialog";
import { SessionTemplateList } from "./SessionTemplateList";
import { TemplateReReviewBanner } from "./TemplateReReviewBanner";

type CreateDialogContext = {
  sequenceId?: string;
  sourceSeanceId?: string | null;
};

export function SessionPlannerPage() {
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>("");
  const [selectedVersionId, setSelectedVersionId] = useState<string>("");
  const [createDialog, setCreateDialog] = useState<CreateDialogContext | null>(null);
  const [editingTemplate, setEditingTemplate] = useState<SessionTemplateSummary | null>(null);

  const subjectsQuery = useQuery({
    queryKey: subjectKeys.list(),
    queryFn: () => fetchSubjects(),
  });

  const subjects = subjectsQuery.data ?? [];

  const effectiveSubjectId = useMemo(() => {
    if (selectedSubjectId && subjects.some((s) => s.id === selectedSubjectId)) {
      return selectedSubjectId;
    }
    const firstActive = subjects.find((subject) => subject.status === "active");
    return firstActive?.id ?? subjects[0]?.id ?? "";
  }, [selectedSubjectId, subjects]);

  const versionsQuery = useQuery({
    queryKey: curriculumKeys.versions(effectiveSubjectId),
    queryFn: () => fetchSubjectVersions(effectiveSubjectId),
    enabled: effectiveSubjectId !== "",
  });

  // C1 Clarification 1: only approved and read-only superseded curriculum versions are eligible for planning reads.
  const eligibleVersions = useMemo(
    () =>
      (versionsQuery.data ?? []).filter(
        (v) => v.status === "approved" || v.status === "superseded",
      ),
    [versionsQuery.data],
  );

  const effectiveVersion = useMemo(() => {
    if (selectedVersionId) {
      const matched = eligibleVersions.find((v) => v.id === selectedVersionId);
      if (matched) return matched;
    }
    const approved = eligibleVersions.find((v) => v.status === "approved");
    return approved ?? eligibleVersions[0] ?? null;
  }, [eligibleVersions, selectedVersionId]);

  const effectiveVersionId = effectiveVersion?.id ?? "";
  const canMutate = effectiveVersion?.status === "approved";

  const hierarchyQuery = useQuery({
    queryKey: curriculumKeys.hierarchy(effectiveVersionId),
    queryFn: () => fetchCurriculumVersionHierarchy(effectiveVersionId),
    enabled: effectiveVersionId !== "",
    retry: false,
  });

  const listFilters = useMemo(
    () =>
      effectiveSubjectId && effectiveVersionId
        ? { subjectId: effectiveSubjectId, curriculumVersionId: effectiveVersionId }
        : {},
    [effectiveSubjectId, effectiveVersionId],
  );

  const templatesQuery = useQuery({
    queryKey: sessionTemplateKeys.list(listFilters),
    queryFn: () => fetchSessionTemplates(listFilters),
    enabled: effectiveSubjectId !== "" && effectiveVersionId !== "",
  });

  const reReviewFlagsQuery = useQuery({
    queryKey: curriculumKeys.reReviewFlags(effectiveSubjectId),
    queryFn: () => fetchReReviewFlags(effectiveSubjectId),
    enabled: effectiveSubjectId !== "",
  });

  const templates = templatesQuery.data ?? [];
  const pendingFlagTemplateIds = useMemo(() => {
    const ids = new Set<string>();
    for (const flag of reReviewFlagsQuery.data ?? []) {
      if (
        flag.status === "pending_re_review" &&
        flag.targetType === "session_template" &&
        flag.sessionTemplateId
      ) {
        ids.add(flag.sessionTemplateId);
      }
    }
    return ids;
  }, [reReviewFlagsQuery.data]);

  const hasOnlyDraftCurriculum =
    effectiveSubjectId !== "" &&
    !versionsQuery.isPending &&
    !versionsQuery.isError &&
    eligibleVersions.length === 0;

  return (
    <div className="space-y-6">
      {/* Breadcrumb + Header */}
      <header className="border-b border-border pb-4">
        <nav
          aria-label="Fil d'Ariane"
          className="mb-3 flex items-center gap-2 text-xs text-text-muted"
        >
          <Link to="/formateur/dashboard" className="hover:text-text-secondary">
            Accueil
          </Link>
          <span aria-hidden="true">›</span>
          <span className="text-text-secondary">Planificateur de Séances</span>
        </nav>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-text-primary">
              Planificateur de Séances
            </h1>
            <p className="mt-1 text-sm text-text-secondary">
              Créez vos modèles de séances à la demande depuis un curriculum approuvé, puis préparez
              et approuvez leur plan pédagogique.
            </p>
          </div>

          <button
            type="button"
            disabled={!canMutate || !hierarchyQuery.data}
            onClick={() => setCreateDialog({})}
            className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-primary-cobalt-fg shadow-xs transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Créer une séance</span>
          </button>
        </div>
      </header>

      {/* Subject & Curriculum Version selectors */}
      <section
        aria-label="Sélection du contexte de planification"
        className="rounded-lg border border-border bg-surface p-5 shadow-xs"
      >
        {subjectsQuery.isPending ? (
          <p className="text-sm text-text-secondary">Chargement des matières…</p>
        ) : subjectsQuery.isError ? (
          <div
            role="alert"
            className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-sm text-status-red-fg"
          >
            {subjectsQuery.error instanceof ApiError
              ? subjectsQuery.error.message
              : "Impossible de charger la liste des matières."}
          </div>
        ) : subjects.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-medium text-text-primary">
                Aucune matière enregistrée pour le moment.
              </p>
              <p className="text-xs text-text-secondary">
                Créez d&apos;abord une matière et approuvez son curriculum officiel avant de
                planifier des séances.
              </p>
            </div>
            <Link
              to="/formateur/subjects/new"
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-primary-cobalt-fg shadow-xs transition-colors hover:bg-primary-cobalt-hover"
            >
              Créer une matière
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label
                htmlFor="planner-subject-select"
                className="mb-1 block text-xs font-medium text-text-primary"
              >
                Matière
              </label>
              <select
                id="planner-subject-select"
                value={effectiveSubjectId}
                onChange={(event) => {
                  setSelectedSubjectId(event.target.value);
                  setSelectedVersionId("");
                }}
                className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary outline-none transition-shadow focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
              >
                {subjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.code} — {subject.name}
                    {subject.status === "archived" ? " (Archivée)" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="planner-version-select"
                className="mb-1 block text-xs font-medium text-text-primary"
              >
                Version du curriculum officiel
              </label>
              <select
                id="planner-version-select"
                value={effectiveVersionId}
                disabled={versionsQuery.isPending || eligibleVersions.length === 0}
                onChange={(event) => setSelectedVersionId(event.target.value)}
                className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary outline-none transition-shadow focus:border-transparent focus:ring-2 focus:ring-primary-cobalt disabled:cursor-not-allowed disabled:bg-surface-secondary disabled:text-text-muted"
              >
                {versionsQuery.isPending ? (
                  <option value="">Chargement des versions…</option>
                ) : eligibleVersions.length === 0 ? (
                  <option value="">Aucune version approuvée disponible</option>
                ) : (
                  eligibleVersions.map((version) => (
                    <option key={version.id} value={version.id}>
                      v{version.versionNumber} ·{" "}
                      {version.status === "approved"
                        ? "Approuvée (active)"
                        : "Remplacée (lecture seule)"}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>
        )}
      </section>

      {/* Curriculum superseded read-only notice */}
      {effectiveVersion?.status === "superseded" ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-status-yellow-border bg-status-yellow-light/60 px-4 py-3 text-xs text-status-yellow-fg"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            Vous consultez la version historique remplacée{" "}
            <strong className="font-mono">v{effectiveVersion.versionNumber}</strong> en lecture
            seule. Sélectionnez la version officielle actuellement approuvée pour créer ou modifier
            des modèles de séances.
          </p>
        </div>
      ) : null}

      {/* Template re-review flags banner or error */}
      {effectiveSubjectId && reReviewFlagsQuery.isError ? (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-4 py-3 text-xs text-status-red-fg"
        >
          {reReviewFlagsQuery.error instanceof ApiError
            ? reReviewFlagsQuery.error.message
            : "Impossible de charger les signalements de révision des modèles."}
        </div>
      ) : effectiveSubjectId && reReviewFlagsQuery.data ? (
        <TemplateReReviewBanner subjectId={effectiveSubjectId} flags={reReviewFlagsQuery.data} />
      ) : null}

      {/* Main planning content */}
      {effectiveSubjectId !== "" && versionsQuery.isPending ? (
        <div className="rounded-lg border border-border bg-surface p-8 text-center text-sm text-text-secondary">
          Chargement des versions du curriculum…
        </div>
      ) : versionsQuery.isError ? (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-4 py-3 text-sm text-status-red-fg"
        >
          {versionsQuery.error instanceof ApiError
            ? versionsQuery.error.message
            : "Impossible de charger les versions du curriculum."}
        </div>
      ) : hasOnlyDraftCurriculum ? (
        <div className="rounded-lg border border-border bg-surface p-8 text-center space-y-3">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-surface-secondary text-text-muted">
            <FolderTree className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-text-primary">
              Curriculum officiel non encore approuvé
            </h2>
            <p className="mx-auto max-w-lg text-xs text-text-secondary">
              Aucun modèle de séance ni plan pédagogique ne peut être créé tant qu&apos;une version
              officielle du curriculum n&apos;a pas été approuvée dans le Studio Curriculum.
            </p>
          </div>
          <Link
            to={`/formateur/subjects/${effectiveSubjectId}/curriculum`}
            className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-primary-cobalt-fg shadow-xs transition-colors hover:bg-primary-cobalt-hover"
          >
            Ouvrir le Studio Curriculum
          </Link>
        </div>
      ) : effectiveVersionId !== "" ? (
        hierarchyQuery.isPending || templatesQuery.isPending ? (
          <div className="rounded-lg border border-border bg-surface p-8 text-center text-sm text-text-secondary">
            Chargement de la structure officielle et des modèles de séances…
          </div>
        ) : hierarchyQuery.isError ? (
          <div
            role="alert"
            className="rounded-md border border-status-red-border bg-status-red-light px-4 py-3 text-sm text-status-red-fg"
          >
            {hierarchyQuery.error instanceof ApiError
              ? hierarchyQuery.error.message
              : "Impossible de charger la hiérarchie officielle du curriculum."}
          </div>
        ) : templatesQuery.isError ? (
          <div
            role="alert"
            className="rounded-md border border-status-red-border bg-status-red-light px-4 py-3 text-sm text-status-red-fg"
          >
            {templatesQuery.error instanceof ApiError
              ? templatesQuery.error.message
              : "Impossible de charger les modèles de séances."}
          </div>
        ) : hierarchyQuery.data ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
              <div className="flex items-center gap-2">
                <CalendarDays className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
                <span className="tabular-nums">
                  <strong className="text-text-primary">{templates.length}</strong> modèle(s) de
                  séance sur cette version
                </span>
              </div>
              <span className="text-text-muted">
                Les séances extraites du référentiel restent en lecture seule ; créez vos modèles de
                séances à la demande.
              </span>
            </div>

            <SessionTemplateList
              hierarchy={hierarchyQuery.data}
              templates={templates}
              pendingFlagTemplateIds={pendingFlagTemplateIds}
              canMutate={canMutate}
              onCreateForSequence={(sequenceId, sourceSeanceId) =>
                setCreateDialog({ sequenceId, sourceSeanceId: sourceSeanceId ?? null })
              }
              onEditTemplate={(template) => setEditingTemplate(template)}
            />
          </div>
        ) : null
      ) : null}

      {/* On-demand creation dialog — mounted only while open */}
      {createDialog !== null && hierarchyQuery.data ? (
        <CreateSessionTemplateDialog
          key={`${createDialog.sequenceId ?? "default"}-${createDialog.sourceSeanceId ?? "none"}`}
          hierarchy={hierarchyQuery.data}
          initialSequenceId={createDialog.sequenceId}
          initialSourceSeanceId={createDialog.sourceSeanceId ?? null}
          onClose={() => setCreateDialog(null)}
        />
      ) : null}

      {/* Shared metadata edit dialog — mounted only while open */}
      {editingTemplate !== null ? (
        <EditSessionTemplateDialog
          key={editingTemplate.id}
          template={editingTemplate}
          onClose={() => setEditingTemplate(null)}
        />
      ) : null}
    </div>
  );
}
