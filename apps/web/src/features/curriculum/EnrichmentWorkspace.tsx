import { useMemo, useState } from "react";
import { Layers, Plus, ShieldAlert } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CurriculumVersionSummaryDto, InstructorAmendmentDto } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { AmendmentCard } from "./AmendmentCard";
import { AmendmentFormPanel, type AmendmentFormMode } from "./AmendmentFormPanel";
import {
  approveAmendment,
  confirmAmendmentCompatibility,
  createAmendment,
  createNewAmendmentVersion,
  fetchSubjectAmendments,
  rejectAmendment,
  revokeAmendmentCompatibility,
  submitAmendmentForReview,
  updateAmendmentDraft,
} from "./curriculum-api";
import { curriculumKeys } from "./curriculum-keys";

interface EnrichmentWorkspaceProps {
  subjectId: string;
  versions: readonly CurriculumVersionSummaryDto[];
  highlightedAmendmentId: string | null;
}

export function EnrichmentWorkspace({
  subjectId,
  versions,
  highlightedAmendmentId,
}: EnrichmentWorkspaceProps) {
  const queryClient = useQueryClient();
  const [formMode, setFormMode] = useState<AmendmentFormMode | null>(null);

  const eligibleVersions = useMemo(
    () => versions.filter((v) => v.status === "draft" || v.status === "approved"),
    [versions],
  );
  const activeApprovedVersion = useMemo(
    () => versions.find((v) => v.status === "approved") ?? null,
    [versions],
  );

  const amendmentsQuery = useQuery({
    queryKey: curriculumKeys.amendments(subjectId, activeApprovedVersion?.id),
    queryFn: () => fetchSubjectAmendments(subjectId, activeApprovedVersion?.id),
    enabled: subjectId !== "",
  });

  async function invalidateEnrichmentQueries() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: curriculumKeys.subject(subjectId) }),
    ]);
  }

  const createMutation = useMutation({
    mutationFn: (payload: Parameters<typeof createAmendment>[1]) =>
      createAmendment(subjectId, payload),
    onSuccess: async () => {
      setFormMode(null);
      await invalidateEnrichmentQueries();
    },
  });

  const editMutation = useMutation({
    mutationFn: ({
      amendmentId,
      payload,
    }: {
      amendmentId: string;
      payload: Parameters<typeof updateAmendmentDraft>[1];
    }) => updateAmendmentDraft(amendmentId, payload),
    onSuccess: async () => {
      setFormMode(null);
      await invalidateEnrichmentQueries();
    },
  });

  const newVersionMutation = useMutation({
    mutationFn: ({
      sourceAmendmentId,
      payload,
    }: {
      sourceAmendmentId: string;
      payload: Parameters<typeof createNewAmendmentVersion>[1];
    }) => createNewAmendmentVersion(sourceAmendmentId, payload),
    onSuccess: async () => {
      setFormMode(null);
      await invalidateEnrichmentQueries();
    },
  });

  function resetSiblingActionErrors(
    active: "submit" | "approve" | "reject" | "confirmCompat" | "revokeCompat",
  ) {
    if (active !== "submit") submitMutation.reset();
    if (active !== "approve") approveMutation.reset();
    if (active !== "reject") rejectMutation.reset();
    if (active !== "confirmCompat") confirmCompatMutation.reset();
    if (active !== "revokeCompat") revokeCompatMutation.reset();
  }

  const submitMutation = useMutation({
    mutationFn: (amendmentId: string) => submitAmendmentForReview(amendmentId),
    onMutate: () => resetSiblingActionErrors("submit"),
    onSuccess: invalidateEnrichmentQueries,
  });

  const approveMutation = useMutation({
    mutationFn: ({ amendmentId, reviewNote }: { amendmentId: string; reviewNote?: string }) =>
      approveAmendment(amendmentId, reviewNote),
    onMutate: () => resetSiblingActionErrors("approve"),
    onSuccess: invalidateEnrichmentQueries,
  });

  const rejectMutation = useMutation({
    mutationFn: ({ amendmentId, reviewNote }: { amendmentId: string; reviewNote: string }) =>
      rejectAmendment(amendmentId, reviewNote),
    onMutate: () => resetSiblingActionErrors("reject"),
    onSuccess: invalidateEnrichmentQueries,
  });

  const confirmCompatMutation = useMutation({
    mutationFn: ({
      amendmentId,
      curriculumVersionId,
      note,
    }: {
      amendmentId: string;
      curriculumVersionId: string;
      note?: string;
    }) => confirmAmendmentCompatibility(amendmentId, curriculumVersionId, note),
    onMutate: () => resetSiblingActionErrors("confirmCompat"),
    onSuccess: invalidateEnrichmentQueries,
  });

  const revokeCompatMutation = useMutation({
    mutationFn: ({
      amendmentId,
      compatibilityId,
      revocationReason,
    }: {
      amendmentId: string;
      compatibilityId: string;
      revocationReason: string;
    }) => revokeAmendmentCompatibility(amendmentId, compatibilityId, revocationReason),
    onMutate: () => resetSiblingActionErrors("revokeCompat"),
    onSuccess: invalidateEnrichmentQueries,
  });

  const isBusy =
    createMutation.isPending ||
    editMutation.isPending ||
    newVersionMutation.isPending ||
    submitMutation.isPending ||
    approveMutation.isPending ||
    rejectMutation.isPending ||
    confirmCompatMutation.isPending ||
    revokeCompatMutation.isPending;

  const actionError =
    submitMutation.error ??
    approveMutation.error ??
    rejectMutation.error ??
    confirmCompatMutation.error ??
    revokeCompatMutation.error;

  const amendments = useMemo(() => amendmentsQuery.data?.amendments ?? [], [amendmentsQuery.data]);

  // Group amendments by amendmentGroupId so each logical enrichment shows its latest version
  // (plus expandable history of all versions in the group).
  const groupedAmendments = useMemo(() => {
    const byGroup = new Map<string, InstructorAmendmentDto[]>();
    for (const item of amendments) {
      const list = byGroup.get(item.amendmentGroupId) ?? [];
      list.push(item);
      byGroup.set(item.amendmentGroupId, list);
    }
    return Array.from(byGroup.values()).map((groupItems) => {
      const sorted = [...groupItems].sort((a, b) => b.versionNumber - a.versionNumber);
      const highlightedItem = highlightedAmendmentId
        ? sorted.find((item) => item.id === highlightedAmendmentId)
        : undefined;
      const primary = highlightedItem ?? sorted[0]!;
      const hasOpenVersion = sorted.some(
        (item) => item.lifecycleStatus === "draft" || item.lifecycleStatus === "in_review",
      );
      return { primary, history: sorted, hasOpenVersion };
    });
  }, [amendments, highlightedAmendmentId]);

  return (
    <section aria-label="Espace Enrichissement pédagogique Formateur" className="space-y-5">
      {/* Persistent Spec4 §3.5 Invariant Banner */}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-status-yellow-border bg-status-yellow-light/60 p-4 text-xs text-status-yellow-fg">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">
              Couche Enrichissement pédagogique (Formateur) — strictement distincte du référentiel
              officiel
            </p>
            <p className="leading-relaxed">
              Tout contenu créé ici porte en permanence la classification{" "}
              <code className="rounded bg-surface px-1 py-0.5 font-mono text-text-primary">
                instructor_defined
              </code>{" "}
              et n'est jamais présenté comme une exigence officielle. Approuver un amendement ne
              modifie ni n'incrémente jamais la version officielle du curriculum ; sa réutilisation
              sur une version officielle ultérieure exige une confirmation explicite de
              compatibilité.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={eligibleVersions.length === 0 || formMode !== null}
          onClick={() =>
            setFormMode({
              kind: "create",
              defaultVersionId: activeApprovedVersion?.id ?? eligibleVersions[0]?.id ?? "",
            })
          }
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-primary-cobalt px-4 text-xs font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Nouvel amendement</span>
        </button>
      </div>

      {eligibleVersions.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface p-6 text-sm text-text-secondary">
          Extrayez d'abord au moins une version officielle (brouillon ou approuvée) dans l'onglet{" "}
          <strong>Référentiel officiel</strong> avant de créer un amendement Formateur.
        </div>
      ) : null}

      {actionError ? (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-4 py-3 text-sm text-status-red-fg"
        >
          {actionError instanceof ApiError
            ? actionError.message
            : "L'opération sur l'amendement a échoué."}
        </div>
      ) : null}

      {formMode ? (
        <AmendmentFormPanel
          key={
            formMode.kind === "create"
              ? `create:${formMode.defaultVersionId}`
              : formMode.kind === "edit_draft"
                ? `edit:${formMode.amendment.id}`
                : `new:${formMode.sourceAmendment.id}:${formMode.defaultVersionId}`
          }
          mode={formMode}
          eligibleVersions={eligibleVersions}
          isSubmitting={
            createMutation.isPending || editMutation.isPending || newVersionMutation.isPending
          }
          submitError={
            formMode.kind === "create"
              ? createMutation.error
              : formMode.kind === "edit_draft"
                ? editMutation.error
                : newVersionMutation.error
          }
          onCancel={() => {
            createMutation.reset();
            editMutation.reset();
            newVersionMutation.reset();
            setFormMode(null);
          }}
          onSubmitCreate={async (payload) => {
            await createMutation.mutateAsync(payload);
          }}
          onSubmitEditDraft={async (amendmentId, payload) => {
            await editMutation.mutateAsync({ amendmentId, payload });
          }}
          onSubmitNewVersion={async (sourceAmendmentId, payload) => {
            await newVersionMutation.mutateAsync({ sourceAmendmentId, payload });
          }}
        />
      ) : null}

      {amendmentsQuery.isPending ? (
        <div className="rounded-lg border border-border bg-surface p-8 text-sm text-text-secondary">
          Chargement des amendements Formateur…
        </div>
      ) : amendmentsQuery.error ? (
        <div
          role="alert"
          className="rounded-lg border border-status-red-border bg-status-red-light p-6 text-sm text-status-red-fg space-y-3"
        >
          <p>
            {amendmentsQuery.error instanceof ApiError
              ? amendmentsQuery.error.message
              : "Impossible de charger les amendements Formateur."}
          </p>
          <button
            type="button"
            onClick={() => {
              void amendmentsQuery.refetch();
            }}
            className="h-8 rounded-md border border-status-red-border bg-surface px-3 text-xs font-medium text-status-red-fg hover:bg-surface-secondary"
          >
            Réessayer
          </button>
        </div>
      ) : groupedAmendments.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface p-8 text-center shadow-xs">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-secondary text-text-muted">
            <Layers className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-3 text-base font-semibold text-text-primary">
            Aucun amendement Formateur enregistré
          </h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-text-secondary">
            Ajoutez des exemples contextualisés, des contraintes d'équipement ou des adaptations de
            séquencement sans altérer le référentiel officiel.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {groupedAmendments.map(({ primary, history, hasOpenVersion }) => (
            <AmendmentCard
              key={primary.id}
              amendment={primary}
              groupHistory={history}
              hasOpenVersionInGroup={hasOpenVersion}
              activeApprovedVersion={activeApprovedVersion}
              highlighted={highlightedAmendmentId === primary.id}
              isBusy={isBusy}
              onEditDraft={(am) => setFormMode({ kind: "edit_draft", amendment: am })}
              onCreateNewVersion={(am) =>
                setFormMode({
                  kind: "new_version",
                  sourceAmendment: am,
                  defaultVersionId: activeApprovedVersion?.id ?? eligibleVersions[0]?.id ?? "",
                })
              }
              onSubmitForReview={async (id) => {
                await submitMutation.mutateAsync(id);
              }}
              onApprove={async (id, reviewNote) => {
                await approveMutation.mutateAsync({ amendmentId: id, reviewNote });
              }}
              onReject={async (id, reviewNote) => {
                await rejectMutation.mutateAsync({ amendmentId: id, reviewNote });
              }}
              onConfirmCompatibility={async (id, curriculumVersionId, note) => {
                await confirmCompatMutation.mutateAsync({
                  amendmentId: id,
                  curriculumVersionId,
                  note,
                });
              }}
              onRevokeCompatibility={async (id, compatibilityId, revocationReason) => {
                await revokeCompatMutation.mutateAsync({
                  amendmentId: id,
                  compatibilityId,
                  revocationReason,
                });
              }}
            />
          ))}
        </div>
      )}
    </section>
  );
}
