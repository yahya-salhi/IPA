import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  Layers,
  Lock,
  PenLine,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type { ExtractionResponse, SourceDocument } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import {
  canApproveVersion,
  countModuleIssues,
  deriveModuleReconciliationStatus,
  formatFileSize,
  formatFrenchDateTime,
  formatProvenanceLabel,
  formatShortHash,
  getModuleDisplayNumber,
  indexAppliedCorrections,
  isBlockingIssueOpen,
  partitionCurriculumIssues,
  summarizeHoursState,
} from "./curriculum-view-model";
import { CurriculumIssuesPanel } from "./CurriculumIssuesPanel";
import { HoursReconciliationCard } from "./HoursReconciliationCard";
import { InlineCorrectionField } from "./InlineCorrectionField";
import { ModuleDetailCard } from "./ModuleDetailCard";
import {
  AiProposalTag,
  OriginBadge,
  ProvenanceBadges,
  ReconciliationStatusBadge,
  SourceCoveragePills,
  VersionStatusBadge,
} from "./ProvenanceBadge";
import { UnassignedOccurrenceCard } from "./UnassignedOccurrenceCard";
import { SourceVersionHistoryPanel } from "./SourceVersionHistoryPanel";

type ReviewTab = "structure" | "competencies" | "issues" | "sources";

interface CurriculumReviewStepProps {
  subjectPlannedHours: number;
  sources: readonly SourceDocument[];
  extraction: ExtractionResponse;
  isBusy: boolean;
  mutationError: unknown;
  onApplyCorrection: (fieldPath: string, value: string | number) => Promise<void>;
  onResolveIssue: (issueId: string, decision: string) => Promise<void>;
  onGoToSources: () => void;
  onGoToExtract: () => void;
  onGoToApprove: () => void;
}

export function CurriculumReviewStep({
  subjectPlannedHours,
  sources,
  extraction,
  isBusy,
  mutationError,
  onApplyCorrection,
  onResolveIssue,
  onGoToSources,
  onGoToExtract,
  onGoToApprove,
}: CurriculumReviewStepProps) {
  const { proposal, issues, version, appliedCorrections } = extraction;
  const [activeTab, setActiveTab] = useState<ReviewTab>("structure");
  const [selectedModuleIndex, setSelectedModuleIndex] = useState(0);
  const [selectedUnassignedIndex, setSelectedUnassignedIndex] = useState<number | null>(null);
  const [selectedSequenceIndex, setSelectedSequenceIndex] = useState(0);
  const [collapsedModules, setCollapsedModules] = useState<Record<number, boolean>>({});

  const sourcesById = useMemo(
    () => new Map(sources.map((doc) => [doc.id, doc] as const)),
    [sources],
  );
  const correctionsByPath = useMemo(
    () => indexAppliedCorrections(appliedCorrections),
    [appliedCorrections],
  );
  const partitioned = useMemo(() => partitionCurriculumIssues(issues), [issues]);
  const hoursSummary = useMemo(
    () => summarizeHoursState(proposal, issues, subjectPlannedHours),
    [proposal, issues, subjectPlannedHours],
  );

  const isStale = Boolean(version?.staleRevision);
  const isApproved = version?.status === "approved";
  const isSuperseded = version?.status === "superseded";
  const isReadOnly = !version || version.status !== "draft" || isStale;
  const readyToApprove = canApproveVersion(version, issues);

  const unassignedOccurrences = proposal.unassignedOccurrences ?? [];
  const safeUnassignedIndex =
    selectedUnassignedIndex !== null && selectedUnassignedIndex < unassignedOccurrences.length
      ? selectedUnassignedIndex
      : null;
  const selectedUnassigned =
    safeUnassignedIndex !== null ? unassignedOccurrences[safeUnassignedIndex] : undefined;

  const safeModuleIndex =
    proposal.modules.length === 0 ? -1 : Math.min(selectedModuleIndex, proposal.modules.length - 1);
  const selectedModule = safeModuleIndex >= 0 ? proposal.modules[safeModuleIndex] : undefined;

  const moduleCodes = new Set(
    proposal.modules.flatMap((mod) => [mod.code.value, getModuleDisplayNumber(mod)]),
  );
  const orphanSequences = proposal.sequences
    .map((sequence, index) => ({ sequence, index }))
    .filter(({ sequence }) => !moduleCodes.has(sequence.moduleCode.value));

  const safeSequenceIndex =
    proposal.sequences.length === 0
      ? -1
      : Math.min(selectedSequenceIndex, proposal.sequences.length - 1);
  const selectedSequence =
    safeSequenceIndex >= 0 ? proposal.sequences[safeSequenceIndex] : undefined;

  const errorMessage =
    mutationError instanceof ApiError
      ? mutationError.message
      : mutationError
        ? "L'opération a échoué. Vérifiez les données saisies et réessayez."
        : null;

  return (
    <div className="space-y-4">
      {isStale ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-yellow-border bg-status-yellow-light p-4 text-sm text-status-yellow-fg"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                Cette version est obsolète et ne peut pas être approuvée
              </p>
              <p className="mt-0.5 text-xs">
                Les corrections, résolutions et l'approbation sont verrouillées sur cette version.
                Relancez l'extraction pour créer une nouvelle version.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onGoToExtract}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-status-yellow-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Réextraire maintenant</span>
          </button>
        </div>
      ) : null}

      {isApproved ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-4 text-sm text-text-primary shadow-2xs">
          <div className="flex items-start gap-2.5">
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-primary-cobalt"
              aria-hidden="true"
            />
            <div>
              <p className="font-semibold">
                Version v{version.versionNumber} approuvée et figée (lecture seule)
              </p>
              <p className="mt-0.5 text-xs text-text-secondary">
                {version.approvedAt
                  ? `Approuvée le ${formatFrenchDateTime(version.approvedAt)}. `
                  : ""}
                La base officielle approuvée est immuable et ne peut être modifiée ni par correction
                directe ni par amendement d'enrichissement.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
            <Lock className="h-3 w-3" aria-hidden="true" />
            <span>Immuable</span>
          </span>
        </div>
      ) : null}

      {isSuperseded && version ? (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-secondary p-4 text-xs text-text-secondary">
          <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Cette version v{version.versionNumber} a été remplacée (lecture seule). Consultez ou
            approuvez une révision plus récente.
          </span>
        </div>
      ) : null}

      {errorMessage ? (
        <p
          role="alert"
          className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-sm text-status-red-fg"
        >
          {errorMessage}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left column (3 cols): Plan du curriculum */}
        <aside
          aria-label="Plan du curriculum extrait"
          className="rounded-lg border border-border bg-surface shadow-xs lg:col-span-3 flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
                <h2 className="text-xs font-semibold text-text-primary">Plan extrait</h2>
              </div>
              <span className="font-mono text-xs text-text-muted tabular-nums">
                {hoursSummary.moduleHoursSum} h
              </span>
            </div>

            <div className="max-h-[560px] space-y-2 overflow-y-auto p-3">
              {proposal.modules.length === 0 ? (
                <p className="rounded-md border border-dashed border-border p-3 text-xs text-text-muted">
                  Aucun module extrait dans cette version.
                </p>
              ) : (
                proposal.modules.map((mod, modIndex) => {
                  const isSelected = safeUnassignedIndex === null && modIndex === safeModuleIndex;
                  const isCollapsed = Boolean(collapsedModules[modIndex]);
                  const displayNumber = getModuleDisplayNumber(mod);
                  const childSequences = proposal.sequences
                    .map((sequence, seqIndex) => ({ sequence, seqIndex }))
                    .filter(
                      ({ sequence }) =>
                        sequence.moduleCode.value === mod.code.value ||
                        sequence.moduleCode.value === displayNumber,
                    );
                  const counts = countModuleIssues(modIndex, issues);
                  const reconciliationStatus = deriveModuleReconciliationStatus(
                    mod,
                    modIndex,
                    issues,
                  );

                  return (
                    <div
                      key={`${mod.code.value}:${modIndex}`}
                      className="rounded-md border border-border-light bg-surface"
                    >
                      <div
                        className={`rounded-md p-2 transition-colors ${
                          isSelected
                            ? "bg-primary-cobalt-light text-primary-cobalt"
                            : "hover:bg-surface-secondary"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedUnassignedIndex(null);
                            setSelectedModuleIndex(modIndex);
                            const firstChild = childSequences[0];
                            if (firstChild) {
                              setSelectedSequenceIndex(firstChild.seqIndex);
                            }
                            setCollapsedModules((prev) => ({
                              ...prev,
                              [modIndex]: !prev[modIndex],
                            }));
                            setActiveTab("structure");
                          }}
                          className="flex w-full min-w-0 items-start gap-2 text-left"
                        >
                          {isCollapsed ? (
                            <ChevronRight
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-muted"
                              aria-hidden="true"
                            />
                          ) : (
                            <ChevronDown
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-muted"
                              aria-hidden="true"
                            />
                          )}
                          <span
                            className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                              counts.openBlockers > 0
                                ? "bg-status-red"
                                : counts.warnings > 0
                                  ? "bg-status-yellow"
                                  : "bg-primary-cobalt"
                            }`}
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="font-mono text-[11px] font-semibold text-primary-cobalt">
                                N° {displayNumber}
                              </span>
                              <span className="font-mono text-[11px] text-text-muted tabular-nums">
                                {mod.plannedHours !== undefined
                                  ? `${mod.plannedHours.value} h`
                                  : "—"}
                              </span>
                            </div>
                            <p className="line-clamp-2 text-xs font-semibold text-text-primary">
                              {mod.title.value}
                            </p>
                            <div className="flex flex-wrap items-center gap-1">
                              <SourceCoveragePills coverage={mod.sourceCoverage ?? []} />
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <ReconciliationStatusBadge status={reconciliationStatus} />
                              {counts.openBlockers > 0 || counts.warnings > 0 ? (
                                <span className="text-[11px] text-text-muted">
                                  {counts.openBlockers > 0 ? `${counts.openBlockers} bloc.` : ""}
                                  {counts.openBlockers > 0 && counts.warnings > 0 ? " · " : ""}
                                  {counts.warnings > 0 ? `${counts.warnings} avert.` : ""}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </button>
                      </div>

                      {!isCollapsed && childSequences.length > 0 ? (
                        <div className="space-y-1 border-t border-border-light bg-surface-secondary/40 p-1.5">
                          {childSequences.map(({ sequence, seqIndex }) => {
                            const isSeqSelected = seqIndex === safeSequenceIndex;
                            const seqHasBlocker = issues.some(
                              (issue) =>
                                isBlockingIssueOpen(issue) &&
                                issue.fieldPath.startsWith(`sequences[${seqIndex}]`),
                            );
                            return (
                              <button
                                key={`${sequence.code.value}:${seqIndex}`}
                                type="button"
                                onClick={() => {
                                  setSelectedUnassignedIndex(null);
                                  setSelectedModuleIndex(modIndex);
                                  setSelectedSequenceIndex(seqIndex);
                                  setActiveTab("structure");
                                }}
                                className={`flex w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors ${
                                  isSeqSelected
                                    ? "bg-primary-cobalt text-white font-medium"
                                    : "text-text-secondary hover:bg-surface hover:text-text-primary"
                                }`}
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${
                                      isSeqSelected
                                        ? "bg-surface"
                                        : seqHasBlocker
                                          ? "bg-status-red"
                                          : "bg-slate-grey-border"
                                    }`}
                                    aria-hidden="true"
                                  />
                                  <span className="truncate">{sequence.title.value}</span>
                                </span>
                                <span className="shrink-0 tabular-nums text-xs">
                                  {sequence.plannedHours !== undefined
                                    ? `${sequence.plannedHours.value} h`
                                    : "—"}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}

              {unassignedOccurrences.length > 0 ? (
                <div className="rounded-md border border-status-red-border bg-status-red-light/50 p-2 space-y-1.5">
                  <p className="text-xs font-semibold text-status-red-fg">
                    Numéros non identifiés ({unassignedOccurrences.length})
                  </p>
                  {unassignedOccurrences.map((occ, index) => (
                    <button
                      key={occ.id}
                      type="button"
                      onClick={() => {
                        setSelectedUnassignedIndex(index);
                        setActiveTab("structure");
                      }}
                      className={`flex w-full flex-col gap-1 rounded px-2 py-1.5 text-left text-xs transition-colors ${
                        safeUnassignedIndex === index
                          ? "bg-primary-cobalt text-white font-medium"
                          : "bg-surface text-text-primary hover:bg-surface-secondary"
                      }`}
                    >
                      <span className="truncate">
                        {occ.rawTitle ?? `Section sans numéro (${occ.reference.location})`}
                      </span>
                      <span
                        className={`font-mono text-[11px] ${
                          safeUnassignedIndex === index ? "text-white/85" : "text-text-muted"
                        }`}
                      >
                        {occ.assignedModuleNumber
                          ? `Attribué : N° ${occ.assignedModuleNumber}`
                          : `Numéro non identifié · ${occ.reference.location}`}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}

              {orphanSequences.length > 0 ? (
                <div className="rounded-md border border-status-red-border bg-status-red-light/50 p-2 space-y-1">
                  <p className="text-xs font-semibold text-status-red-fg">
                    Séquences hors module ({orphanSequences.length})
                  </p>
                  {orphanSequences.map(({ sequence, index }) => (
                    <button
                      key={`orphan:${index}`}
                      type="button"
                      onClick={() => {
                        setSelectedUnassignedIndex(null);
                        setSelectedSequenceIndex(index);
                        setActiveTab("structure");
                      }}
                      className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs ${
                        index === safeSequenceIndex
                          ? "bg-primary-cobalt text-white font-medium"
                          : "bg-surface text-text-primary hover:bg-surface-secondary"
                      }`}
                    >
                      <span className="truncate">{sequence.title.value}</span>
                      <span className="font-mono text-xs">
                        {sequence.plannedHours !== undefined
                          ? `${sequence.plannedHours.value} h`
                          : "—"}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          <div className="border-t border-border p-3 text-xs text-text-muted">
            Cliquez sur un module ou une séquence pour examiner sa provenance et appliquer des
            corrections.
          </div>
        </aside>

        {/* Center column (6 cols): Review tabs */}
        <section
          className={`overflow-hidden rounded-lg bg-surface shadow-xs lg:col-span-6 ${
            isApproved
              ? "border border-border"
              : "border border-dashed border-synthesis-purple-border"
          }`}
        >
          <div
            role="tablist"
            aria-label="Vues de révision du curriculum"
            className="grid grid-cols-2 border-b border-border bg-surface-secondary/50 sm:grid-cols-4"
          >
            {(
              [
                ["structure", "Structure", PenLine],
                ["competencies", "Compétences", CheckCircle2],
                ["issues", `Signalements (${partitioned.openBlockers.length})`, ShieldAlert],
                ["sources", `Sources (${sources.length})`, FileText],
              ] as const
            ).map(([tabId, label, Icon]) => (
              <button
                key={tabId}
                type="button"
                role="tab"
                aria-selected={activeTab === tabId}
                onClick={() => setActiveTab(tabId)}
                className={`flex items-center justify-center gap-1.5 border-b-2 px-2 py-3 text-xs font-medium transition-colors ${
                  activeTab === tabId
                    ? "border-primary-cobalt bg-surface text-primary-cobalt font-semibold"
                    : "border-transparent text-text-secondary hover:bg-surface/80"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>

          <div className="p-5">
            {activeTab === "structure" ? (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {isApproved ? (
                    <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
                      Référentiel officiel approuvé
                    </span>
                  ) : (
                    <AiProposalTag label="[Proposition extraite — À valider]" />
                  )}
                  <span className="text-xs text-text-muted">
                    Toute correction conserve les références sources d'origine.
                  </span>
                </div>

                {/* Official total block with strict D-15 enforcement */}
                <section
                  aria-label="Total officiel extrait du programme"
                  className="rounded-md border border-border bg-surface-secondary/30 p-4 space-y-2.5"
                >
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
                    Total officiel du programme (approvedTotalsHours)
                  </h3>

                  {hoursSummary.officialTotal.kind === "present" ? (
                    <div className="space-y-2">
                      <InlineCorrectionField
                        key={`approvedTotalsHours:${hoursSummary.officialTotal.value}`}
                        id="corr-approved-totals"
                        label="Total officiel"
                        fieldPath="approvedTotalsHours"
                        value={hoursSummary.officialTotal.value}
                        type="number"
                        unit="h"
                        disabled={isReadOnly}
                        isSaving={isBusy}
                        onSave={onApplyCorrection}
                      />
                      <ProvenanceBadges
                        references={hoursSummary.officialTotal.references}
                        sourcesById={sourcesById}
                      />
                    </div>
                  ) : hoursSummary.officialTotal.kind === "conflict" ? (
                    <div className="space-y-2">
                      <p className="text-xs text-status-red-fg">
                        Conflit officiel non tranché : sélectionnez l'une des valeurs issues des
                        documents officiels ci-dessous et documentez la décision dans l'onglet{" "}
                        <strong>Signalements</strong>.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {hoursSummary.officialTotal.conflict.values.map((candidate) => (
                          <button
                            key={`${candidate.value}:${candidate.reference.documentVersionId}:${candidate.reference.location}`}
                            type="button"
                            disabled={isReadOnly || isBusy}
                            onClick={() => {
                              const parsed = Number(candidate.value);
                              if (Number.isFinite(parsed)) {
                                void onApplyCorrection("approvedTotalsHours", parsed);
                              }
                            }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-primary-cobalt-light hover:text-primary-cobalt disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <span>Adopter {candidate.value} h</span>
                            <span className="font-mono text-text-muted">
                              ({formatProvenanceLabel(candidate.reference, sourcesById)})
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-text-secondary">
                      Aucun total officiel détecté dans les sources officielles. La création d'un
                      total officiel sans source candidate est bloquée pour préserver la traçabilité
                      (D-15). La durée prévue Formateur ({subjectPlannedHours} h) reste distincte.
                    </p>
                  )}
                </section>

                {/* Selected unassigned occurrence (Case E) or selected logical module */}
                {selectedUnassigned && safeUnassignedIndex !== null ? (
                  <UnassignedOccurrenceCard
                    key={selectedUnassigned.id}
                    occurrence={selectedUnassigned}
                    occurrenceIndex={safeUnassignedIndex}
                    sourcesById={sourcesById}
                    isReadOnly={isReadOnly}
                    isBusy={isBusy}
                    onAssignModuleNumber={onApplyCorrection}
                  />
                ) : selectedModule ? (
                  <ModuleDetailCard
                    key={`${selectedModule.code.value}:${safeModuleIndex}`}
                    module={selectedModule}
                    moduleIndex={safeModuleIndex}
                    totalModules={proposal.modules.length}
                    proposal={proposal}
                    issues={issues}
                    sourcesById={sourcesById}
                    correctionsByPath={correctionsByPath}
                    isReadOnly={isReadOnly}
                    isBusy={isBusy}
                    onApplyCorrection={onApplyCorrection}
                    onSelectSequence={(seqIdx) => setSelectedSequenceIndex(seqIdx)}
                  />
                ) : null}

                {/* Selected sequence */}
                {selectedSequence ? (
                  <section
                    aria-label="Détail de la séquence sélectionnée"
                    className="rounded-md border border-border bg-surface p-4 space-y-3"
                  >
                    <h3 className="text-sm font-semibold text-text-primary">
                      Séquence sélectionnée ({safeSequenceIndex + 1}/{proposal.sequences.length})
                    </h3>

                    <div className="space-y-2 border-b border-border-light pb-3">
                      <InlineCorrectionField
                        key={`sequences[${safeSequenceIndex}].code:${selectedSequence.code.value}`}
                        id={`corr-seq-code-${safeSequenceIndex}`}
                        label="Code séquence"
                        fieldPath={`sequences[${safeSequenceIndex}].code`}
                        value={selectedSequence.code.value}
                        type="text"
                        disabled={isReadOnly}
                        isSaving={isBusy}
                        onSave={onApplyCorrection}
                      />
                      <ProvenanceBadges
                        references={selectedSequence.code.references}
                        sourcesById={sourcesById}
                      />
                    </div>

                    <div className="space-y-2 border-b border-border-light pb-3">
                      <InlineCorrectionField
                        key={`sequences[${safeSequenceIndex}].moduleCode:${selectedSequence.moduleCode.value}`}
                        id={`corr-seq-mod-${safeSequenceIndex}`}
                        label="Code module parent"
                        fieldPath={`sequences[${safeSequenceIndex}].moduleCode`}
                        value={selectedSequence.moduleCode.value}
                        type="text"
                        disabled={isReadOnly}
                        isSaving={isBusy}
                        onSave={onApplyCorrection}
                      />
                      <ProvenanceBadges
                        references={selectedSequence.moduleCode.references}
                        sourcesById={sourcesById}
                      />
                    </div>

                    <div className="space-y-2 border-b border-border-light pb-3">
                      <InlineCorrectionField
                        key={`sequences[${safeSequenceIndex}].title:${selectedSequence.title.value}`}
                        id={`corr-seq-title-${safeSequenceIndex}`}
                        label="Titre séquence"
                        fieldPath={`sequences[${safeSequenceIndex}].title`}
                        value={selectedSequence.title.value}
                        type="text"
                        disabled={isReadOnly}
                        isSaving={isBusy}
                        onSave={onApplyCorrection}
                      />
                      <ProvenanceBadges
                        references={selectedSequence.title.references}
                        sourcesById={sourcesById}
                      />
                    </div>

                    <div className="space-y-2 border-b border-border-light pb-3">
                      {selectedSequence.plannedHours !== undefined ? (
                        <>
                          <InlineCorrectionField
                            key={`sequences[${safeSequenceIndex}].plannedHours:${selectedSequence.plannedHours.value}`}
                            id={`corr-seq-hours-${safeSequenceIndex}`}
                            label="Durée séquence"
                            fieldPath={`sequences[${safeSequenceIndex}].plannedHours`}
                            value={selectedSequence.plannedHours.value}
                            type="number"
                            unit="h"
                            disabled={isReadOnly}
                            isSaving={isBusy}
                            onSave={onApplyCorrection}
                          />
                          <ProvenanceBadges
                            references={selectedSequence.plannedHours.references}
                            sourcesById={sourcesById}
                          />
                        </>
                      ) : (
                        <p className="text-xs text-text-muted">
                          Durée séquence : non précisée dans les sources officielles.
                        </p>
                      )}
                    </div>

                    {selectedSequence.objectives.length > 0 ? (
                      <div className="space-y-2 border-b border-border-light pb-3">
                        <p className="text-xs font-semibold text-text-secondary">Objectifs</p>
                        {selectedSequence.objectives.map((objective, objIndex) => (
                          <div key={`obj:${objIndex}`} className="space-y-1">
                            <InlineCorrectionField
                              key={`sequences[${safeSequenceIndex}].objectives[${objIndex}]:${objective.value}`}
                              id={`corr-seq-obj-${safeSequenceIndex}-${objIndex}`}
                              label={`Objectif ${objIndex + 1}`}
                              fieldPath={`sequences[${safeSequenceIndex}].objectives[${objIndex}]`}
                              value={objective.value}
                              type="text"
                              disabled={isReadOnly}
                              isSaving={isBusy}
                              onSave={onApplyCorrection}
                            />
                            <ProvenanceBadges
                              references={objective.references}
                              sourcesById={sourcesById}
                            />
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {selectedSequence.competencyCodes.length > 0 ? (
                      <div className="space-y-2 border-b border-border-light pb-3">
                        <p className="text-xs font-semibold text-text-secondary">
                          Compétences rattachées
                        </p>
                        {selectedSequence.competencyCodes.map((code, codeIndex) => (
                          <div key={`code:${codeIndex}`} className="space-y-1">
                            <InlineCorrectionField
                              key={`sequences[${safeSequenceIndex}].competencyCodes[${codeIndex}]:${code.value}`}
                              id={`corr-seq-comp-${safeSequenceIndex}-${codeIndex}`}
                              label={`Code ${codeIndex + 1}`}
                              fieldPath={`sequences[${safeSequenceIndex}].competencyCodes[${codeIndex}]`}
                              value={code.value}
                              type="text"
                              disabled={isReadOnly}
                              isSaving={isBusy}
                              onSave={onApplyCorrection}
                            />
                            <ProvenanceBadges
                              references={code.references}
                              sourcesById={sourcesById}
                            />
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {selectedSequence.seances.length > 0 ? (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-text-secondary">
                          Séances extraites ({selectedSequence.seances.length})
                        </p>
                        {selectedSequence.seances.map((seance, seanceIndex) => (
                          <div
                            key={`seance:${seanceIndex}`}
                            className="space-y-2 rounded border border-border-light bg-surface-secondary/30 p-2.5"
                          >
                            <InlineCorrectionField
                              key={`sequences[${safeSequenceIndex}].seances[${seanceIndex}].title:${seance.title.value}`}
                              id={`corr-seance-title-${safeSequenceIndex}-${seanceIndex}`}
                              label={`Séance ${seanceIndex + 1}`}
                              fieldPath={`sequences[${safeSequenceIndex}].seances[${seanceIndex}].title`}
                              value={seance.title.value}
                              type="text"
                              disabled={isReadOnly}
                              isSaving={isBusy}
                              onSave={onApplyCorrection}
                            />
                            <ProvenanceBadges
                              references={seance.title.references}
                              sourcesById={sourcesById}
                            />
                            <InlineCorrectionField
                              key={`sequences[${safeSequenceIndex}].seances[${seanceIndex}].plannedMinutes:${seance.plannedMinutes.value}`}
                              id={`corr-seance-min-${safeSequenceIndex}-${seanceIndex}`}
                              label="Durée (min)"
                              fieldPath={`sequences[${safeSequenceIndex}].seances[${seanceIndex}].plannedMinutes`}
                              value={seance.plannedMinutes.value}
                              type="number"
                              unit="min"
                              disabled={isReadOnly}
                              isSaving={isBusy}
                              onSave={onApplyCorrection}
                            />
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </section>
                ) : null}
              </div>
            ) : null}

            {activeTab === "competencies" ? (
              <div className="space-y-5">
                <section aria-label="Compétences extraites" className="space-y-3">
                  <h3 className="text-sm font-semibold text-text-primary">
                    Compétences ({proposal.competencies.length})
                  </h3>
                  {proposal.competencies.length === 0 ? (
                    <p className="text-xs text-text-muted">Aucune compétence extraite.</p>
                  ) : (
                    proposal.competencies.map((comp, compIndex) => (
                      <article
                        key={`${comp.code.value}:${compIndex}`}
                        className="rounded-md border border-border bg-surface p-3.5 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-text-primary">
                            {comp.code.value}
                          </span>
                          <OriginBadge origin={comp.origin} />
                        </div>

                        <InlineCorrectionField
                          key={`competencies[${compIndex}].code:${comp.code.value}`}
                          id={`corr-comp-code-${compIndex}`}
                          label="Code compétence"
                          fieldPath={`competencies[${compIndex}].code`}
                          value={comp.code.value}
                          type="text"
                          disabled={isReadOnly}
                          isSaving={isBusy}
                          onSave={onApplyCorrection}
                        />
                        <InlineCorrectionField
                          key={`competencies[${compIndex}].description:${comp.description.value}`}
                          id={`corr-comp-desc-${compIndex}`}
                          label="Intitulé"
                          fieldPath={`competencies[${compIndex}].description`}
                          value={comp.description.value}
                          type="text"
                          disabled={isReadOnly}
                          isSaving={isBusy}
                          onSave={onApplyCorrection}
                        />
                        <ProvenanceBadges
                          references={comp.code.references}
                          sourcesById={sourcesById}
                        />
                      </article>
                    ))
                  )}
                </section>

                <section aria-label="Critères d'évaluation" className="space-y-3">
                  <h3 className="text-sm font-semibold text-text-primary">
                    Critères d'évaluation ({proposal.evaluationCriteria.length})
                  </h3>
                  {proposal.evaluationCriteria.length === 0 ? (
                    <p className="text-xs text-text-muted">Aucun critère d'évaluation extrait.</p>
                  ) : (
                    proposal.evaluationCriteria.map((criterion, critIndex) => (
                      <article
                        key={`${criterion.code.value}:${critIndex}`}
                        className="rounded-md border border-border bg-surface p-3.5 space-y-2.5"
                      >
                        <InlineCorrectionField
                          key={`evaluationCriteria[${critIndex}].code:${criterion.code.value}`}
                          id={`corr-crit-code-${critIndex}`}
                          label="Code critère"
                          fieldPath={`evaluationCriteria[${critIndex}].code`}
                          value={criterion.code.value}
                          type="text"
                          disabled={isReadOnly}
                          isSaving={isBusy}
                          onSave={onApplyCorrection}
                        />
                        <InlineCorrectionField
                          key={`evaluationCriteria[${critIndex}].description:${criterion.description.value}`}
                          id={`corr-crit-desc-${critIndex}`}
                          label="Description"
                          fieldPath={`evaluationCriteria[${critIndex}].description`}
                          value={criterion.description.value}
                          type="text"
                          disabled={isReadOnly}
                          isSaving={isBusy}
                          onSave={onApplyCorrection}
                        />
                        <ProvenanceBadges
                          references={criterion.code.references}
                          sourcesById={sourcesById}
                        />
                      </article>
                    ))
                  )}
                </section>
              </div>
            ) : null}

            {activeTab === "issues" ? (
              <CurriculumIssuesPanel
                proposal={proposal}
                issues={issues}
                sourcesById={sourcesById}
                isReadOnly={isReadOnly}
                isBusy={isBusy}
                onResolveIssue={onResolveIssue}
                onSelectOfficialTotalCandidate={(value) =>
                  onApplyCorrection("approvedTotalsHours", value)
                }
                onAdoptConflictCandidate={onApplyCorrection}
              />
            ) : null}

            {activeTab === "sources" ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-text-primary">
                    Sources officielles du dossier ({sources.length})
                  </h3>
                  <button
                    type="button"
                    onClick={onGoToSources}
                    className="h-8 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                  >
                    Déposer ou remplacer une source
                  </button>
                </div>
                {sources.length === 0 ? (
                  <p className="text-xs text-text-muted">Aucune source déposée.</p>
                ) : (
                  <ul className="space-y-2.5">
                    {sources.map((doc) => (
                      <li
                        key={doc.id}
                        className="rounded-md border border-border bg-surface-secondary/40 p-3 text-xs space-y-1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-text-primary">
                            {doc.originalFilename}
                          </span>
                          <span className="font-mono text-text-muted">
                            {doc.category} · v{doc.versionNumber}
                          </span>
                        </div>
                        <p className="font-mono text-text-muted">
                          {formatFileSize(doc.sizeBytes)} · SHA-256 {formatShortHash(doc.sha256)}
                        </p>
                        <SourceVersionHistoryPanel
                          sourceId={doc.id}
                          currentVersionNumber={doc.versionNumber}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
          </div>
        </section>

        {/* Right rail (3 cols) */}
        <aside className="space-y-4 lg:col-span-3">
          <HoursReconciliationCard summary={hoursSummary} sourcesById={sourcesById} />

          <section
            aria-label="État de la version"
            className="rounded-lg border border-border bg-surface p-4 shadow-xs space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-text-primary">État du curriculum</h2>
              {version ? <VersionStatusBadge version={version} /> : null}
            </div>

            <dl className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <dt className="text-text-secondary">Blocages ouverts</dt>
                <dd className="font-semibold tabular-nums text-text-primary">
                  {partitioned.openBlockers.length}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-text-secondary">Avertissements</dt>
                <dd className="font-semibold tabular-nums text-text-primary">
                  {partitioned.warnings.length}
                </dd>
              </div>
            </dl>

            <button
              type="button"
              onClick={isStale ? onGoToExtract : onGoToApprove}
              className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>{isStale ? "Relancer l'extraction" : "Passer à l'approbation"}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            {!readyToApprove && version?.status === "draft" && !isStale ? (
              <p className="text-xs text-text-muted">
                Résolvez les {partitioned.openBlockers.length} blocage(s) pour activer
                l'approbation.
              </p>
            ) : null}
          </section>

          <section
            aria-label="Séparation officiel et enrichissement pédagogique"
            className="rounded-lg border border-border bg-surface-secondary/50 p-4 text-xs space-y-1.5"
          >
            <h2 className="font-semibold text-text-primary">Couche officielle vs enrichissement</h2>
            <p className="leading-relaxed text-text-secondary">
              Cet espace porte uniquement sur la base officielle du curriculum (spec4 §3.5). Les
              ajouts et amendements pédagogiques du Formateur relèvent de l'onglet distinct{" "}
              <strong>Enrichissement pédagogique</strong> et ne modifient jamais silencieusement les
              exigences officielles.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
