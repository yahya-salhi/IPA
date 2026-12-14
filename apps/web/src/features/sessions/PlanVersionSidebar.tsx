import { useState } from "react";
import {
  Bot,
  ChevronDown,
  ChevronRight,
  Copy,
  FilePlus2,
  GitCompare,
  Info,
} from "lucide-react";
import type { SessionTemplateVersionSummary } from "@ipa/contracts";
import {
  CREATION_MODE_LABELS,
  formatFrenchDateTime,
  getVersionStatusBadgeMeta,
  partitionPlanVersions,
} from "./plan-view-model";

interface PlanVersionSidebarProps {
  versions: readonly SessionTemplateVersionSummary[];
  selectedVersionId: string | null;
  isBlankManualMode: boolean;
  canCreateVersion: boolean;
  canGenerateAi: boolean;
  aiDisabledReason: string | null;
  isCloning: boolean;
  onSelectVersion: (versionId: string) => void;
  onStartBlankManual: () => void;
  onOpenGenerateDialog: (parentVersionId?: string) => void;
  onCloneVersion: (version: SessionTemplateVersionSummary) => void;
  onOpenCompareDialog: () => void;
}

/**
 * Version ordering & multi-draft ergonomics sidebar (ADR-10 §2.9):
 * 1. Current `approved` pinned first (if present).
 * 2. Open `in_review` and `draft` ordered `versionNumber DESC`.
 * 3. Collapsible historical (`superseded`, `rejected`, `archived`) ordered `versionNumber DESC`.
 * Non-blocking housekeeping hint when >= 5 open candidates accumulate (ADR-08 §3.3).
 */
export function PlanVersionSidebar({
  versions,
  selectedVersionId,
  isBlankManualMode,
  canCreateVersion,
  canGenerateAi,
  aiDisabledReason,
  isCloning,
  onSelectVersion,
  onStartBlankManual,
  onOpenGenerateDialog,
  onCloneVersion,
  onOpenCompareDialog,
}: PlanVersionSidebarProps) {
  const [showHistorical, setShowHistorical] = useState(false);

  const partitioned = partitionPlanVersions(versions);
  const versionNumberById = new Map<string, number>();
  for (const version of versions) {
    versionNumberById.set(version.id, version.versionNumber);
  }

  function renderVersionRow(version: SessionTemplateVersionSummary) {
    const isSelected = !isBlankManualMode && selectedVersionId === version.id;
    const statusBadge = getVersionStatusBadgeMeta(version);
    const parentNumber =
      version.parentVersionId !== null ? versionNumberById.get(version.parentVersionId) : undefined;

    return (
      <li key={version.id}>
        <div
          className={`rounded-md border p-3 text-xs transition-colors space-y-2 ${
            isSelected
              ? "border-primary-cobalt bg-primary-cobalt-light/40"
              : "border-border bg-surface hover:bg-surface-secondary/40"
          }`}
        >
          <button
            type="button"
            onClick={() => onSelectVersion(version.id)}
            aria-label={`Version v${version.versionNumber} (${statusBadge.label})`}
            aria-current={isSelected ? "true" : undefined}
            className="w-full text-left space-y-1.5 outline-none focus-visible:ring-2 focus-visible:ring-primary-cobalt rounded-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="font-mono text-sm font-semibold text-text-primary tabular-nums">
                v{version.versionNumber}
              </span>
              <span
                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusBadge.className}`}
              >
                {statusBadge.label}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-text-secondary">
              <span>{CREATION_MODE_LABELS[version.creationMode]}</span>
              {parentNumber !== undefined ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">depuis v{parentNumber}</span>
                </>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-text-muted">
              <span>{formatFrenchDateTime(version.updatedAt)}</span>
              <span className="tabular-nums">
                {version.blockingCount > 0
                  ? `${version.blockingCount} blocage(s)`
                  : `${version.warningCount} avertissement(s)`}
              </span>
            </div>
          </button>

          {canCreateVersion ? (
            <div className="flex items-center justify-end border-t border-border-light pt-2">
              <button
                type="button"
                disabled={isCloning}
                onClick={() => onCloneVersion(version)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-surface px-2.5 text-[11px] font-medium text-text-primary transition-colors hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Copy className="h-3 w-3" aria-hidden="true" />
                <span>Cloner v{version.versionNumber}</span>
              </button>
            </div>
          ) : null}
        </div>
      </li>
    );
  }

  return (
    <section
      aria-label="Versions du plan pédagogique"
      className="rounded-lg border border-border bg-surface p-5 shadow-xs space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-text-primary">
            Versions du plan ({versions.length})
          </h2>
          <p className="text-xs text-text-muted">
            Version approuvée épinglée en tête, puis brouillons ouverts.
          </p>
        </div>

        {versions.length >= 2 ? (
          <button
            type="button"
            onClick={onOpenCompareDialog}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
          >
            <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Comparer</span>
          </button>
        ) : null}
      </div>

      {/* Creation triggers (manual always available when curriculum is approved; AI gated independently) */}
      <div className="flex flex-col gap-2">
        <button
          type="button"
          disabled={!canCreateVersion}
          onClick={onStartBlankManual}
          className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-50"
        >
          <FilePlus2 className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
          <span>Nouveau plan manuel</span>
        </button>

        <button
          type="button"
          disabled={!canGenerateAi}
          onClick={() =>
            onOpenGenerateDialog(
              partitioned.currentApproved?.id ?? selectedVersionId ?? undefined,
            )
          }
          className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-primary-cobalt-fg shadow-xs transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Bot className="h-4 w-4" aria-hidden="true" />
          <span>
            {partitioned.currentApproved ? "Régénérer un brouillon IA" : "Générer un plan par IA"}
          </span>
        </button>

        {aiDisabledReason ? (
          <p role="status" className="text-[11px] text-text-muted">
            {aiDisabledReason}
          </p>
        ) : null}
      </div>

      {/* Non-blocking housekeeping hint when >= 5 open candidates accumulate (ADR-08 §3.3) */}
      {partitioned.showHousekeepingHint ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border border-border bg-surface-secondary/50 p-3 text-xs text-text-secondary"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
          <p>
            Vous avez {partitioned.openCandidates.length} versions ouvertes en parallèle. Pensez à
            archiver les brouillons non retenus pour garder la liste lisible.
          </p>
        </div>
      ) : null}

      {versions.length === 0 ? (
        <p className="text-xs text-text-muted">
          Aucune version enregistrée pour ce modèle de séance. Créez un plan manuel ou lancez une
          génération IA.
        </p>
      ) : (
        <div className="space-y-4">
          {/* 1. Pinned current approved */}
          {partitioned.currentApproved ? (
            <div className="space-y-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                Plan approuvé actif
              </h3>
              <ul className="space-y-2">{renderVersionRow(partitioned.currentApproved)}</ul>
            </div>
          ) : null}

          {/* 2. Open candidates (in_review / draft DESC) */}
          <div className="space-y-1.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              Brouillons &amp; révisions ouverts ({partitioned.openCandidates.length})
            </h3>
            {partitioned.openCandidates.length === 0 ? (
              <p className="text-xs text-text-muted">Aucun brouillon ouvert.</p>
            ) : (
              <ul className="space-y-2">{partitioned.openCandidates.map(renderVersionRow)}</ul>
            )}
          </div>

          {/* 3. Collapsible historical versions */}
          {partitioned.historical.length > 0 ? (
            <div className="border-t border-border pt-3 space-y-2">
              <button
                type="button"
                aria-expanded={showHistorical}
                onClick={() => setShowHistorical((prev) => !prev)}
                className="flex w-full items-center justify-between text-xs font-semibold text-text-secondary hover:text-text-primary"
              >
                <span>Historique ({partitioned.historical.length})</span>
                {showHistorical ? (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
              {showHistorical ? (
                <ul className="space-y-2">{partitioned.historical.map(renderVersionRow)}</ul>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
