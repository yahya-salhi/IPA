import { useEffect, useMemo, useRef, useState } from "react";
import { GitCompare, Lock, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import {
  SESSION_DELIVERY_TYPES,
  type SessionDeliveryType,
  type SessionTemplateVersionSummary,
} from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { fetchPlanVersionDetail, sessionTemplateKeys } from "../../api/session-templates";
import { computeClientPlanComparison, type ClientDiffChangeKind } from "./plan-client-diff";
import {
  ACTIVITY_PHASE_LABELS,
  ASSESSMENT_METHOD_LABELS,
  CREATION_MODE_LABELS,
  DELIVERY_TYPE_LABELS,
  OBJECTIVE_CLASSIFICATION_LABELS,
  RESOURCE_CATEGORY_LABELS,
  RESOURCE_REQUIREMENT_LABELS,
  formatDurationMinutes,
  getVersionStatusBadgeMeta,
} from "./plan-view-model";

function isSessionDeliveryType(value: string | number): value is SessionDeliveryType {
  return (
    typeof value === "string" &&
    SESSION_DELIVERY_TYPES.some((candidate) => candidate === value)
  );
}

function formatFramingValue(field: string, value: string | number): string {
  if (field === "deliveryType" && isSessionDeliveryType(value)) {
    return DELIVERY_TYPE_LABELS[value];
  }
  return String(value);
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const CHANGE_BADGE_META: Record<ClientDiffChangeKind, { label: string; className: string }> = {
  added: {
    label: "Ajouté",
    className: "border-primary-cobalt-border bg-primary-cobalt-light text-primary-cobalt",
  },
  removed: {
    label: "Retiré",
    className: "border-status-red-border bg-status-red-light text-status-red-fg",
  },
  modified: {
    label: "Modifié",
    className: "border-status-yellow-border bg-status-yellow-light text-status-yellow-fg",
  },
  unchanged: {
    label: "Inchangé",
    className: "border-border bg-surface-secondary text-text-muted",
  },
};

function renderChangeBadge(kind: ClientDiffChangeKind) {
  const meta = CHANGE_BADGE_META[kind];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

interface PlanVersionCompareDialogProps {
  sessionId: string;
  versions: readonly SessionTemplateVersionSummary[];
  initialLeftId?: string;
  initialRightId?: string;
  onClose: () => void;
}

/**
 * Pure client-side side-by-side comparison modal (ADR-10 §2.9).
 * Compares any two versions on the SAME `session_template`, loads full details on demand,
 * keeps Layer A provenance, Layer B validation, and canonical content visually separate,
 * and never mutates or approves either version.
 */
export function PlanVersionCompareDialog({
  sessionId,
  versions,
  initialLeftId,
  initialRightId,
  onClose,
}: PlanVersionCompareDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const sorted = useMemo(
    () => [...versions].sort((a, b) => b.versionNumber - a.versionNumber),
    [versions],
  );

  const defaultRightId = initialRightId ?? sorted[0]?.id ?? "";
  const defaultLeftId =
    initialLeftId ?? sorted.find((v) => v.id !== defaultRightId)?.id ?? sorted[0]?.id ?? "";

  const [leftId, setLeftId] = useState<string>(defaultLeftId);
  const [rightId, setRightId] = useState<string>(defaultRightId);
  const [hideUnchanged, setHideUnchanged] = useState(false);

  const leftQuery = useQuery({
    queryKey: sessionTemplateKeys.version(sessionId, leftId),
    queryFn: () => fetchPlanVersionDetail(sessionId, leftId),
    enabled: leftId !== "",
  });

  const rightQuery = useQuery({
    queryKey: sessionTemplateKeys.version(sessionId, rightId),
    queryFn: () => fetchPlanVersionDetail(sessionId, rightId),
    enabled: rightId !== "",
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

  const comparison = useMemo(() => {
    if (!leftQuery.data || !rightQuery.data) return null;
    return computeClientPlanComparison(leftQuery.data, rightQuery.data);
  }, [leftQuery.data, rightQuery.data]);

  const compareError = leftQuery.error ?? rightQuery.error;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="compare-plan-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-void-indigo/60 p-4"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-lg border border-border bg-surface p-6 shadow-lg outline-none space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <GitCompare className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
              <h2
                id="compare-plan-dialog-title"
                className="text-lg font-semibold tracking-tight text-text-primary"
              >
                Comparaison côte à côte des versions du plan
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-secondary px-2 py-0.5 text-[11px] font-medium text-text-secondary">
                <Lock className="h-3 w-3" aria-hidden="true" />
                <span>Lecture seule</span>
              </span>
            </div>
            <p className="mt-0.5 text-xs text-text-secondary">
              Comparaison purement locale entre deux versions du même modèle de séance. Aucune
              version n&apos;est modifiée ni approuvée depuis cette vue.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la comparaison"
            className="rounded-md p-1.5 text-text-muted transition-colors hover:bg-surface-secondary hover:text-text-primary focus:ring-2 focus:ring-primary-cobalt outline-none"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Version pickers + unchanged filter */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label
              htmlFor="compare-left-version"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Version de référence (gauche)
            </label>
            <select
              id="compare-left-version"
              value={leftId}
              onChange={(event) => setLeftId(event.target.value)}
              className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary outline-none focus:ring-2 focus:ring-primary-cobalt"
            >
              {sorted.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.versionNumber} · {getVersionStatusBadgeMeta(v).label} ·{" "}
                  {CREATION_MODE_LABELS[v.creationMode]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="compare-right-version"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Version comparée (droite)
            </label>
            <select
              id="compare-right-version"
              value={rightId}
              onChange={(event) => setRightId(event.target.value)}
              className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary outline-none focus:ring-2 focus:ring-primary-cobalt"
            >
              {sorted.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.versionNumber} · {getVersionStatusBadgeMeta(v).label} ·{" "}
                  {CREATION_MODE_LABELS[v.creationMode]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label
          htmlFor="compare-hide-unchanged"
          className="inline-flex items-center gap-2 text-xs text-text-secondary cursor-pointer"
        >
          <input
            id="compare-hide-unchanged"
            type="checkbox"
            checked={hideUnchanged}
            onChange={(event) => setHideUnchanged(event.target.checked)}
            className="h-4 w-4 rounded border-border text-primary-cobalt focus:ring-2 focus:ring-primary-cobalt"
          />
          <span>Masquer les éléments inchangés</span>
        </label>

        {leftQuery.isPending || rightQuery.isPending ? (
          <p className="rounded-md border border-border bg-surface-secondary/30 p-6 text-center text-sm text-text-secondary">
            Chargement des détails complets des deux versions…
          </p>
        ) : leftQuery.isError || rightQuery.isError ? (
          <div
            role="alert"
            className="rounded-md border border-status-red-border bg-status-red-light px-4 py-3 text-xs text-status-red-fg"
          >
            {compareError instanceof ApiError
              ? compareError.message
              : "Impossible de charger l'une des versions sélectionnées pour comparaison."}
          </div>
        ) : leftQuery.data && rightQuery.data && comparison ? (
          <div className="space-y-5">
            {/* Summary counters */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
              <div className="rounded-md border border-border bg-surface-secondary/35 p-3">
                <p className="text-text-muted">Ajoutés</p>
                <p className="mt-0.5 text-lg font-semibold text-primary-cobalt tabular-nums">
                  {comparison.summary.addedCount}
                </p>
              </div>
              <div className="rounded-md border border-border bg-surface-secondary/35 p-3">
                <p className="text-text-muted">Retirés</p>
                <p className="mt-0.5 text-lg font-semibold text-status-red-fg tabular-nums">
                  {comparison.summary.removedCount}
                </p>
              </div>
              <div className="rounded-md border border-border bg-surface-secondary/35 p-3">
                <p className="text-text-muted">Modifiés</p>
                <p className="mt-0.5 text-lg font-semibold text-status-yellow-fg tabular-nums">
                  {comparison.summary.modifiedCount}
                </p>
              </div>
              <div className="rounded-md border border-border bg-surface-secondary/35 p-3">
                <p className="text-text-muted">Inchangés</p>
                <p className="mt-0.5 text-lg font-semibold text-text-primary tabular-nums">
                  {comparison.summary.unchangedCount}
                </p>
              </div>
            </div>

            {/* Side-by-side Layer B validation vs Layer A provenance metadata cards */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 text-xs">
              {[leftQuery.data, rightQuery.data].map((detail, idx) => (
                <div
                  key={`${idx}-${detail.id}`}
                  className="rounded-md border border-border bg-surface-secondary/30 p-3 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-text-primary">
                      v{detail.versionNumber} ({idx === 0 ? "Gauche" : "Droite"})
                    </span>
                    <span className="text-text-secondary">
                      {CREATION_MODE_LABELS[detail.creationMode]}
                    </span>
                  </div>
                  <p className="text-text-secondary tabular-nums">
                    Validation (Couche B) : {detail.validationReport.blockingCount} blocage(s) ·{" "}
                    {detail.validationReport.warningCount} avertissement(s)
                  </p>
                  <p className="text-text-muted">
                    Provenance IA (Couche A) :{" "}
                    {detail.aiRunProvenance
                      ? `${detail.aiRunProvenance.provider ?? "—"} / ${detail.aiRunProvenance.model ?? "—"}`
                      : "Aucune (version manuelle)"}
                  </p>
                </div>
              ))}
            </div>

            {/* Framing & duration */}
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-text-primary">Cadrage et durées</h3>
              <ul className="space-y-2 text-xs">
                {comparison.framing
                  .filter((item) => !hideUnchanged || item.changeKind !== "unchanged")
                  .map((item) => (
                    <li
                      key={item.field}
                      className="rounded-md border border-border bg-surface p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-text-primary">{item.label}</span>
                        {renderChangeBadge(item.changeKind)}
                      </div>
                      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                        <div className="rounded bg-surface-secondary/40 p-2 text-text-secondary">
                          <span className="block font-mono text-[10px] text-text-muted">
                            v{comparison.leftVersionNumber}
                          </span>
                          {formatFramingValue(item.field, item.left)}
                        </div>
                        <div className="rounded bg-surface-secondary/40 p-2 text-text-primary">
                          <span className="block font-mono text-[10px] text-text-muted">
                            v{comparison.rightVersionNumber}
                          </span>
                          {formatFramingValue(item.field, item.right)}
                        </div>
                      </div>
                    </li>
                  ))}

                {!hideUnchanged || comparison.totalActivityMinutes.changeKind !== "unchanged" ? (
                  <li className="rounded-md border border-border bg-surface p-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-text-primary">
                      Somme des durées d&apos;activités
                    </span>
                    <div className="flex items-center gap-2 font-mono tabular-nums">
                      <span>
                        {formatDurationMinutes(comparison.totalActivityMinutes.left)} →{" "}
                        {formatDurationMinutes(comparison.totalActivityMinutes.right)}
                      </span>
                      {renderChangeBadge(comparison.totalActivityMinutes.changeKind)}
                    </div>
                  </li>
                ) : null}
              </ul>
            </section>

            {/* Objectives & classifications */}
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-text-primary">
                Objectifs d&apos;apprentissage et classifications
              </h3>
              <ul className="space-y-2 text-xs">
                {comparison.learningObjectives
                  .filter((item) => !hideUnchanged || item.changeKind !== "unchanged")
                  .map((item) => (
                    <li
                      key={item.key}
                      className="rounded-md border border-border bg-surface p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-medium text-text-primary">{item.key}</span>
                        {renderChangeBadge(item.changeKind)}
                      </div>
                      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                        <div className="rounded bg-surface-secondary/40 p-2 text-text-secondary space-y-1">
                          {item.left ? (
                            <>
                              <p>{item.left.statement}</p>
                              <p className="font-mono text-[11px] text-text-muted">
                                {OBJECTIVE_CLASSIFICATION_LABELS[item.left.classification]}
                              </p>
                            </>
                          ) : (
                            <p className="italic text-text-muted">Absent</p>
                          )}
                        </div>
                        <div className="rounded bg-surface-secondary/40 p-2 text-text-primary space-y-1">
                          {item.right ? (
                            <>
                              <p>{item.right.statement}</p>
                              <p className="font-mono text-[11px] text-text-muted">
                                {OBJECTIVE_CLASSIFICATION_LABELS[item.right.classification]}
                              </p>
                            </>
                          ) : (
                            <p className="italic text-text-muted">Absent</p>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
              </ul>
            </section>

            {/* Competencies, Prerequisites & Safety */}
            <section className="grid grid-cols-1 gap-4 lg:grid-cols-3 text-xs">
              {[
                { title: "Compétences visées", items: comparison.competencyCodes },
                { title: "Prérequis", items: comparison.prerequisites },
                { title: "Consignes de sécurité", items: comparison.safetyInstructions },
              ].map((group) => {
                const visible = group.items.filter(
                  (i) => !hideUnchanged || i.changeKind !== "unchanged",
                );
                return (
                  <div
                    key={group.title}
                    className="rounded-md border border-border bg-surface p-3 space-y-2"
                  >
                    <h3 className="font-semibold text-text-primary">{group.title}</h3>
                    {visible.length === 0 ? (
                      <p className="text-text-muted">Aucune différence.</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {visible.map((item) => (
                          <li
                            key={`${item.changeKind}-${item.value}`}
                            className="flex items-start justify-between gap-2"
                          >
                            <span className="text-text-primary">{item.value}</span>
                            {renderChangeBadge(item.changeKind)}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </section>

            {/* Methods, Activities & Resources */}
            <section className="space-y-2 text-xs">
              <h3 className="text-sm font-semibold text-text-primary">
                Méthodes, activités chronométrées et ressources
              </h3>
              <ul className="space-y-2">
                {comparison.pedagogicalMethods
                  .filter((i) => !hideUnchanged || i.changeKind !== "unchanged")
                  .map((item) => (
                    <li
                      key={`method-${item.key}`}
                      className="rounded-md border border-border bg-surface p-3 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <strong className="font-mono text-text-primary">Méthode {item.key}</strong>{" "}
                          — {item.right?.name ?? item.left?.name}
                        </span>
                        {renderChangeBadge(item.changeKind)}
                      </div>
                      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                        <div className="rounded bg-surface-secondary/40 p-2 text-text-secondary">
                          {item.left ? `${item.left.name} — ${item.left.rationale}` : "Absente"}
                        </div>
                        <div className="rounded bg-surface-secondary/40 p-2 text-text-primary">
                          {item.right ? `${item.right.name} — ${item.right.rationale}` : "Absente"}
                        </div>
                      </div>
                    </li>
                  ))}

                {comparison.activities
                  .filter((i) => !hideUnchanged || i.changeKind !== "unchanged")
                  .map((item) => (
                    <li
                      key={item.key}
                      className="rounded-md border border-border bg-surface p-3 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-text-primary">
                          Activité #{item.right?.order ?? item.left?.order} —{" "}
                          {item.right?.title ?? item.left?.title}
                        </span>
                        {renderChangeBadge(item.changeKind)}
                      </div>
                      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                        <div className="rounded bg-surface-secondary/40 p-2 text-text-secondary">
                          {item.left
                            ? `${item.left.title} (${item.left.durationMinutes} min · ${ACTIVITY_PHASE_LABELS[item.left.phase]})`
                            : "Absente"}
                        </div>
                        <div className="rounded bg-surface-secondary/40 p-2 text-text-primary">
                          {item.right
                            ? `${item.right.title} (${item.right.durationMinutes} min · ${ACTIVITY_PHASE_LABELS[item.right.phase]})`
                            : "Absente"}
                        </div>
                      </div>
                    </li>
                  ))}

                {comparison.resources
                  .filter((i) => !hideUnchanged || i.changeKind !== "unchanged")
                  .map((item) => (
                    <li
                      key={`res-${item.key}`}
                      className="rounded-md border border-border bg-surface p-3 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <strong className="font-mono text-text-primary">
                            Ressource {item.key}
                          </strong>{" "}
                          — {item.right?.name ?? item.left?.name}
                        </span>
                        {renderChangeBadge(item.changeKind)}
                      </div>
                      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                        <div className="rounded bg-surface-secondary/40 p-2 text-text-secondary">
                          {item.left
                            ? `${item.left.name} (${RESOURCE_CATEGORY_LABELS[item.left.category]} · ${RESOURCE_REQUIREMENT_LABELS[item.left.requirementLevel]})`
                            : "Absente"}
                        </div>
                        <div className="rounded bg-surface-secondary/40 p-2 text-text-primary">
                          {item.right
                            ? `${item.right.name} (${RESOURCE_CATEGORY_LABELS[item.right.category]} · ${RESOURCE_REQUIREMENT_LABELS[item.right.requirementLevel]})`
                            : "Absente"}
                        </div>
                      </div>
                    </li>
                  ))}
              </ul>
            </section>

            {/* Assessment approach */}
            {!hideUnchanged || comparison.assessmentApproach.changeKind !== "unchanged" ? (
              <section className="rounded-md border border-border bg-surface p-3 text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-text-primary">
                    Approche d&apos;évaluation
                  </h3>
                  {renderChangeBadge(comparison.assessmentApproach.changeKind)}
                </div>
                <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                  <div className="rounded bg-surface-secondary/40 p-2 text-text-secondary space-y-1">
                    <p>{comparison.assessmentApproach.left.summary}</p>
                    <p className="text-[11px] text-text-muted">
                      Modalités :{" "}
                      {comparison.assessmentApproach.left.methods
                        .map((m) => ASSESSMENT_METHOD_LABELS[m])
                        .join(", ")}
                    </p>
                    <p className="font-mono text-[11px] text-text-muted">
                      Critères :{" "}
                      {comparison.assessmentApproach.left.evaluationCriteriaCodes.join(", ") || "—"}
                    </p>
                    <p className="text-[11px] text-text-muted">
                      Preuves : {comparison.assessmentApproach.left.observableEvidence.join(" ; ")}
                    </p>
                  </div>
                  <div className="rounded bg-surface-secondary/40 p-2 text-text-primary space-y-1">
                    <p>{comparison.assessmentApproach.right.summary}</p>
                    <p className="text-[11px] text-text-secondary">
                      Modalités :{" "}
                      {comparison.assessmentApproach.right.methods
                        .map((m) => ASSESSMENT_METHOD_LABELS[m])
                        .join(", ")}
                    </p>
                    <p className="font-mono text-[11px] text-text-muted">
                      Critères :{" "}
                      {comparison.assessmentApproach.right.evaluationCriteriaCodes.join(", ") ||
                        "—"}
                    </p>
                    <p className="text-[11px] text-text-secondary">
                      Preuves : {comparison.assessmentApproach.right.observableEvidence.join(" ; ")}
                    </p>
                  </div>
                </div>
              </section>
            ) : null}
          </div>
        ) : null}

        <div className="flex justify-end border-t border-border pt-4">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-md border border-border bg-surface px-4 text-sm font-medium text-text-primary transition-colors hover:bg-surface-secondary"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
}
