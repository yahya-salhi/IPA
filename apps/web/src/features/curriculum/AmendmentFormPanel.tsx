import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AMENDMENT_KINDS,
  amendmentCreateRequestSchema,
  amendmentKindSchema,
  amendmentNewVersionRequestSchema,
  amendmentUpdateDraftRequestSchema,
  amendmentVisibilitySchema,
  type AffectedSessionRef,
  type AmendmentKind,
  type AmendmentVisibility,
  type CurriculumProposal,
  type CurriculumVersionSummaryDto,
  type InstructorAmendmentDto,
} from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { fetchCurriculumVersion } from "./curriculum-api";
import { curriculumKeys } from "./curriculum-keys";
import { OriginBadge } from "./ProvenanceBadge";

export const AMENDMENT_KIND_LABELS: Record<AmendmentKind, string> = {
  addition: "Ajout pédagogique",
  sequencing_adaptation: "Adaptation de séquencement",
  example: "Exemple contextualisé",
  contextual_constraint: "Contrainte locale / matériel",
  competency: "Compétence définie par le Formateur",
  practical_activity: "Activité pratique / TP complémentaire",
  resource: "Ressource complémentaire",
};

interface CanonicalTargetOption {
  id: string;
  ref: AffectedSessionRef;
}

function extractCanonicalTargets(proposal: CurriculumProposal): CanonicalTargetOption[] {
  const options: CanonicalTargetOption[] = [];

  for (const mod of proposal.modules) {
    const modCode = mod.code.value;
    const modNumber = mod.normalizedModuleNumber ?? mod.moduleNumber?.value;
    const modLabel = `Module ${mod.moduleNumber?.value ?? modCode} — ${mod.title.value}`;
    options.push({
      id: `module:${modCode}`,
      ref: {
        scopeType: "module",
        moduleCode: modCode,
        ...(modNumber ? { normalizedModuleNumber: modNumber } : {}),
        label: modLabel,
      },
    });
  }

  for (const seq of proposal.sequences) {
    const seqLabel = `${seq.moduleCode.value} · Séquence ${seq.code.value} — ${seq.title.value}`;
    options.push({
      id: `sequence:${seq.moduleCode.value}:${seq.code.value}`,
      ref: {
        scopeType: "sequence",
        moduleCode: seq.moduleCode.value,
        sequenceCode: seq.code.value,
        label: seqLabel,
      },
    });

    for (const [seanceIndex, seance] of seq.seances.entries()) {
      options.push({
        id: `seance:${seq.moduleCode.value}:${seq.code.value}:${seanceIndex}:${seance.title.value}`,
        ref: {
          scopeType: "seance",
          moduleCode: seq.moduleCode.value,
          sequenceCode: seq.code.value,
          seanceSortOrder: seanceIndex,
          seanceTitle: seance.title.value,
          label: `${seq.moduleCode.value} · ${seq.code.value} · ${seance.title.value}`,
        },
      });
    }
  }

  return options;
}

function refKey(ref: AffectedSessionRef): string {
  return `${ref.scopeType}:${ref.moduleCode}:${ref.sequenceCode ?? ""}:${ref.seanceTitle ?? ""}`;
}

export type AmendmentFormMode =
  | { kind: "create"; defaultVersionId: string }
  | { kind: "edit_draft"; amendment: InstructorAmendmentDto }
  | { kind: "new_version"; sourceAmendment: InstructorAmendmentDto; defaultVersionId: string };

interface AmendmentFormPanelProps {
  mode: AmendmentFormMode;
  eligibleVersions: readonly CurriculumVersionSummaryDto[];
  isSubmitting: boolean;
  submitError: unknown;
  onCancel: () => void;
  onSubmitCreate: (payload: {
    pinnedCurriculumVersionId: string;
    kind: AmendmentKind;
    visibility: AmendmentVisibility;
    title: string;
    content: string;
    reason: string;
    affectedSessions: AffectedSessionRef[];
  }) => Promise<void>;
  onSubmitEditDraft: (
    amendmentId: string,
    payload: {
      kind: AmendmentKind;
      visibility: AmendmentVisibility;
      title: string;
      content: string;
      reason: string;
      affectedSessions: AffectedSessionRef[];
    },
  ) => Promise<void>;
  onSubmitNewVersion: (
    sourceAmendmentId: string,
    payload: {
      pinnedCurriculumVersionId: string;
      kind: AmendmentKind;
      visibility: AmendmentVisibility;
      title: string;
      content: string;
      reason: string;
      affectedSessions: AffectedSessionRef[];
    },
  ) => Promise<void>;
}

export function AmendmentFormPanel({
  mode,
  eligibleVersions,
  isSubmitting,
  submitError,
  onCancel,
  onSubmitCreate,
  onSubmitEditDraft,
  onSubmitNewVersion,
}: AmendmentFormPanelProps) {
  const initialAmendment =
    mode.kind === "edit_draft"
      ? mode.amendment
      : mode.kind === "new_version"
        ? mode.sourceAmendment
        : null;

  const [pinnedVersionId, setPinnedVersionId] = useState<string>(() => {
    if (mode.kind === "edit_draft") return mode.amendment.pinnedCurriculumVersionId;
    if (eligibleVersions.some((v) => v.id === mode.defaultVersionId)) return mode.defaultVersionId;
    return eligibleVersions[0]?.id ?? "";
  });
  const [kind, setKind] = useState<AmendmentKind>(initialAmendment?.kind ?? "addition");
  const [visibility, setVisibility] = useState<AmendmentVisibility>(
    initialAmendment?.visibility ?? "formateur",
  );
  const [title, setTitle] = useState(initialAmendment?.title ?? "");
  const [content, setContent] = useState(initialAmendment?.content ?? "");
  const [reason, setReason] = useState(initialAmendment?.reason ?? "");
  const [selectedRefs, setSelectedRefs] = useState<AffectedSessionRef[]>(
    initialAmendment?.affectedSessions ?? [],
  );
  const [localError, setLocalError] = useState<string | null>(null);

  const pinnedVersionQuery = useQuery({
    queryKey: curriculumKeys.version(pinnedVersionId),
    queryFn: () => fetchCurriculumVersion(pinnedVersionId),
    enabled: pinnedVersionId !== "",
  });

  const targetOptions = useMemo(
    () =>
      pinnedVersionQuery.data ? extractCanonicalTargets(pinnedVersionQuery.data.proposal) : [],
    [pinnedVersionQuery.data],
  );

  const validTargetKeys = useMemo(
    () => new Set(targetOptions.map((option) => refKey(option.ref))),
    [targetOptions],
  );

  const effectiveSelectedRefs = useMemo(
    () =>
      pinnedVersionQuery.data
        ? selectedRefs.filter((ref) => validTargetKeys.has(refKey(ref)))
        : selectedRefs,
    [pinnedVersionQuery.data, selectedRefs, validTargetKeys],
  );

  const droppedPreviousTargetCount = pinnedVersionQuery.data
    ? selectedRefs.length - effectiveSelectedRefs.length
    : 0;

  const selectedKeys = useMemo(
    () => new Set(effectiveSelectedRefs.map(refKey)),
    [effectiveSelectedRefs],
  );

  function toggleTarget(ref: AffectedSessionRef) {
    const key = refKey(ref);
    setSelectedRefs((prev) => {
      const base = pinnedVersionQuery.data
        ? prev.filter((item) => validTargetKeys.has(refKey(item)))
        : prev;
      return base.some((item) => refKey(item) === key)
        ? base.filter((item) => refKey(item) !== key)
        : [...base, ref];
    });
  }

  function handleVersionChange(nextVersionId: string) {
    setPinnedVersionId(nextVersionId);
    // Reset selected targets when switching pinned version so only canonical targets of the new version can be chosen.
    setSelectedRefs([]);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setLocalError(null);

    try {
      if (mode.kind === "create") {
        const parsed = amendmentCreateRequestSchema.safeParse({
          pinnedCurriculumVersionId: pinnedVersionId,
          kind,
          visibility,
          title,
          content,
          reason,
          affectedSessions: effectiveSelectedRefs,
        });
        if (!parsed.success) {
          setLocalError(
            parsed.error.issues[0]?.message ?? "Vérifiez les champs obligatoires de l'amendement.",
          );
          return;
        }
        await onSubmitCreate(parsed.data);
      } else if (mode.kind === "edit_draft") {
        const parsed = amendmentUpdateDraftRequestSchema.safeParse({
          kind,
          visibility,
          title,
          content,
          reason,
          affectedSessions: effectiveSelectedRefs,
        });
        if (!parsed.success) {
          setLocalError(
            parsed.error.issues[0]?.message ?? "Vérifiez les champs obligatoires du brouillon.",
          );
          return;
        }
        await onSubmitEditDraft(mode.amendment.id, {
          kind: parsed.data.kind ?? kind,
          visibility: parsed.data.visibility ?? visibility,
          title: parsed.data.title ?? title.trim(),
          content: parsed.data.content ?? content.trim(),
          reason: parsed.data.reason ?? reason.trim(),
          affectedSessions: parsed.data.affectedSessions ?? effectiveSelectedRefs,
        });
      } else {
        const parsed = amendmentNewVersionRequestSchema.safeParse({
          pinnedCurriculumVersionId: pinnedVersionId,
          kind,
          visibility,
          title,
          content,
          reason,
          affectedSessions: effectiveSelectedRefs,
        });
        if (!parsed.success) {
          setLocalError(
            parsed.error.issues[0]?.message ??
              "Vérifiez les champs obligatoires de la nouvelle version.",
          );
          return;
        }
        await onSubmitNewVersion(mode.sourceAmendment.id, {
          pinnedCurriculumVersionId: parsed.data.pinnedCurriculumVersionId,
          kind: parsed.data.kind ?? kind,
          visibility: parsed.data.visibility ?? visibility,
          title: parsed.data.title ?? title.trim(),
          content: parsed.data.content ?? content.trim(),
          reason: parsed.data.reason ?? reason.trim(),
          affectedSessions: parsed.data.affectedSessions ?? effectiveSelectedRefs,
        });
      }
    } catch {
      // Server error is displayed through submitError state.
    }
  }

  const errorBanner =
    localError ??
    (submitError instanceof ApiError
      ? submitError.message
      : submitError
        ? "Impossible d'enregistrer cet amendement."
        : null);

  const heading =
    mode.kind === "create"
      ? "Nouvel amendement Formateur (v1 — Brouillon)"
      : mode.kind === "edit_draft"
        ? `Modifier le brouillon v${mode.amendment.versionNumber}`
        : `Créer une nouvelle version v${mode.sourceAmendment.versionNumber + 1} (Brouillon)`;

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      aria-label={heading}
      className="rounded-lg border border-border bg-surface p-5 shadow-xs space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-text-primary">{heading}</h3>
          <OriginBadge origin="instructor_defined" />
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="h-8 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
        >
          Annuler
        </button>
      </div>

      {errorBanner ? (
        <div
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-xs text-status-red-fg"
        >
          {errorBanner}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div>
          <label
            htmlFor="amendment-pinned-version"
            className="mb-1 block text-xs font-medium text-text-primary"
          >
            Version officielle épinglée
          </label>
          {mode.kind === "edit_draft" ? (
            <div className="flex h-9 items-center rounded-md border border-border bg-surface-secondary px-3 text-xs text-text-secondary">
              v{mode.amendment.pinnedCurriculumVersionNumber} (épinglage immuable)
            </div>
          ) : (
            <select
              id="amendment-pinned-version"
              value={pinnedVersionId}
              onChange={(event) => handleVersionChange(event.target.value)}
              className="h-9 w-full rounded-md border border-border bg-surface px-3 text-xs text-text-primary outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
            >
              {eligibleVersions.map((ver) => (
                <option key={ver.id} value={ver.id}>
                  v{ver.versionNumber} · {ver.status === "approved" ? "Approuvée" : "Brouillon"}
                </option>
              ))}
            </select>
          )}
        </div>

        <div>
          <label
            htmlFor="amendment-kind"
            className="mb-1 block text-xs font-medium text-text-primary"
          >
            Type d'enrichissement
          </label>
          <select
            id="amendment-kind"
            value={kind}
            onChange={(event) => {
              const parsed = amendmentKindSchema.safeParse(event.target.value);
              if (parsed.success) setKind(parsed.data);
            }}
            className="h-9 w-full rounded-md border border-border bg-surface px-3 text-xs text-text-primary outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
          >
            {AMENDMENT_KINDS.map((key) => (
              <option key={key} value={key}>
                {AMENDMENT_KIND_LABELS[key]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="amendment-visibility"
            className="mb-1 block text-xs font-medium text-text-primary"
          >
            Visibilité cible
          </label>
          <select
            id="amendment-visibility"
            value={visibility}
            onChange={(event) => {
              const parsed = amendmentVisibilitySchema.safeParse(event.target.value);
              if (parsed.success) setVisibility(parsed.data);
            }}
            className="h-9 w-full rounded-md border border-border bg-surface px-3 text-xs text-text-primary outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
          >
            <option value="formateur">Formateur uniquement</option>
            <option value="apprenant">Apprenants (une fois approuvé)</option>
          </select>
        </div>
      </div>

      <div>
        <label
          htmlFor="amendment-title"
          className="mb-1 block text-xs font-medium text-text-primary"
        >
          Titre de l'amendement
        </label>
        <input
          id="amendment-title"
          type="text"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Ex. : Étude de cas sur carte mère ATX du laboratoire"
          className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
        />
      </div>

      <div>
        <label
          htmlFor="amendment-content"
          className="mb-1 block text-xs font-medium text-text-primary"
        >
          Contenu pédagogique (non officiel)
        </label>
        <textarea
          id="amendment-content"
          rows={4}
          value={content}
          onChange={(event) => setContent(event.target.value)}
          placeholder="Décrivez l'ajout, l'exemple, l'adaptation de séquencement ou la contrainte locale…"
          className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
        />
      </div>

      <div>
        <label
          htmlFor="amendment-reason"
          className="mb-1 block text-xs font-medium text-text-primary"
        >
          Justification pédagogique (obligatoire)
        </label>
        <textarea
          id="amendment-reason"
          rows={2}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Pourquoi cet enrichissement est-il pertinent pour votre cohorte ou votre matériel ?"
          className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
        />
      </div>

      <fieldset className="space-y-2 rounded-md border border-border bg-surface-secondary/40 p-3">
        <legend className="px-1 text-xs font-semibold text-text-primary">
          Modules, séquences ou séances concernées (structure officielle de la version épinglée)
        </legend>
        {droppedPreviousTargetCount > 0 ? (
          <p className="rounded border border-status-yellow-border bg-status-yellow-light px-2.5 py-1.5 text-xs text-status-yellow-fg">
            {droppedPreviousTargetCount} cible(s) de la version précédente n'existent plus dans la
            version officielle sélectionnée et ont été retirées. Vérifiez votre sélection.
          </p>
        ) : null}
        {pinnedVersionQuery.isPending ? (
          <p className="text-xs text-text-muted">Chargement de la structure canonique…</p>
        ) : pinnedVersionQuery.error ? (
          <p className="text-xs text-status-red-fg">
            Impossible de charger la structure de la version sélectionnée.
          </p>
        ) : targetOptions.length === 0 ? (
          <p className="text-xs text-text-muted">
            Aucun module, séquence ou séance extrait dans cette version officielle.
          </p>
        ) : (
          <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
            {targetOptions.map((option) => {
              const checked = selectedKeys.has(refKey(option.ref));
              return (
                <label
                  key={option.id}
                  className="flex cursor-pointer items-center gap-2 rounded border border-border bg-surface px-2.5 py-1.5 text-xs text-text-primary hover:bg-surface-secondary/60"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleTarget(option.ref)}
                    className="h-3.5 w-3.5 rounded border-border text-primary-cobalt focus:ring-primary-cobalt"
                  />
                  <span className="font-mono text-[11px] uppercase text-text-muted">
                    {option.ref.scopeType}
                  </span>
                  <span className="truncate">{option.ref.label}</span>
                </label>
              );
            })}
          </div>
        )}
      </fieldset>

      <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
        <button
          type="button"
          onClick={onCancel}
          className="h-9 rounded-md border border-border bg-surface px-4 text-sm font-medium text-text-primary transition-colors hover:bg-surface-secondary"
        >
          Annuler
        </button>
        <button
          type="submit"
          disabled={isSubmitting || targetOptions.length === 0}
          className="h-9 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting
            ? "Enregistrement…"
            : mode.kind === "edit_draft"
              ? "Enregistrer le brouillon"
              : mode.kind === "new_version"
                ? `Créer le brouillon v${mode.sourceAmendment.versionNumber + 1}`
                : "Créer l'amendement (brouillon)"}
        </button>
      </div>
    </form>
  );
}
