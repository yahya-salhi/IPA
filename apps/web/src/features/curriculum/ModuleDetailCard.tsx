import { useState } from "react";
import { ChevronDown, ChevronRight, ClipboardCheck, FileSearch } from "lucide-react";
import type {
  AppliedCorrection,
  CurriculumIssue,
  CurriculumProposal,
  ModuleOccurrence,
  ModuleProposal,
  SourceDocument,
} from "@ipa/contracts";
import {
  deriveModuleReconciliationStatus,
  formatProvenanceLabel,
  getModuleDisplayNumber,
  OCCURRENCE_KIND_LABELS,
} from "./curriculum-view-model";
import { InlineCorrectionField } from "./InlineCorrectionField";
import {
  FormateurCorrectedBadge,
  OriginBadge,
  ProvenanceBadges,
  ReconciliationStatusBadge,
  SourceCoveragePills,
} from "./ProvenanceBadge";

interface ModuleDetailCardProps {
  module: ModuleProposal;
  moduleIndex: number;
  totalModules: number;
  proposal: CurriculumProposal;
  issues: readonly CurriculumIssue[];
  sourcesById: ReadonlyMap<string, SourceDocument>;
  correctionsByPath: ReadonlyMap<string, AppliedCorrection>;
  isReadOnly: boolean;
  isBusy: boolean;
  onApplyCorrection: (fieldPath: string, value: string | number) => Promise<void>;
  onSelectSequence: (sequenceIndex: number) => void;
}

export function ModuleDetailCard({
  module,
  moduleIndex,
  totalModules,
  proposal,
  issues,
  sourcesById,
  correctionsByPath,
  isReadOnly,
  isBusy,
  onApplyCorrection,
  onSelectSequence,
}: ModuleDetailCardProps) {
  const [showOccurrences, setShowOccurrences] = useState(false);

  const displayNumber = getModuleDisplayNumber(module);
  const status = deriveModuleReconciliationStatus(module, moduleIndex, issues);

  const hoursFieldPath = `modules[${moduleIndex}].plannedHours`;
  const titleFieldPath = `modules[${moduleIndex}].title`;
  const numberFieldPath =
    module.moduleNumber !== undefined
      ? `modules[${moduleIndex}].moduleNumber`
      : `modules[${moduleIndex}].code`;

  const hoursConflict = proposal.conflicts.find((c) => c.fieldPath === hoursFieldPath);
  const titleConflict = proposal.conflicts.find((c) => c.fieldPath === titleFieldPath);

  const numberCorrection =
    correctionsByPath.get(`modules[${moduleIndex}].moduleNumber`) ??
    correctionsByPath.get(`modules[${moduleIndex}].code`);
  const titleCorrection = correctionsByPath.get(titleFieldPath);
  const hoursCorrection = correctionsByPath.get(hoursFieldPath);

  const occurrencesById = new Map(
    (proposal.moduleOccurrences ?? []).map((occ) => [occ.id, occ] as const),
  );
  const occurrences: ModuleOccurrence[] = (module.occurrenceIds ?? [])
    .map((id) => occurrencesById.get(id))
    .filter((occ): occ is ModuleOccurrence => occ !== undefined);

  const linkedCompetencies = proposal.competencies.filter(
    (comp) =>
      comp.moduleNumber === displayNumber ||
      (module.competencyCodes ?? []).some((code) => code.value === comp.code.value),
  );
  const linkedCriteria = proposal.evaluationCriteria.filter(
    (crit) =>
      crit.moduleNumber === displayNumber ||
      (module.evaluationCriteriaCodes ?? []).some((code) => code.value === crit.code.value),
  );
  const linkedSequences = proposal.sequences
    .map((sequence, seqIndex) => ({ sequence, seqIndex }))
    .filter(
      ({ sequence }) =>
        sequence.moduleCode.value === module.code.value ||
        sequence.moduleCode.value === displayNumber,
    );

  return (
    <section
      aria-label="Détail du module sélectionné"
      className="rounded-md border border-border bg-surface p-4 space-y-4"
    >
      {/* Header: Numéro + Titre + Couverture + Statut de réconciliation */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border-light pb-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-sm border border-primary-cobalt-border bg-primary-cobalt-light px-2 py-0.5 font-mono text-xs font-semibold text-primary-cobalt">
              Module {displayNumber}
            </span>
            <ReconciliationStatusBadge status={status} />
            <span className="text-xs text-text-muted">
              ({moduleIndex + 1}/{totalModules})
            </span>
          </div>
          <h3 className="text-sm font-semibold text-text-primary">{module.title.value}</h3>
        </div>
        <SourceCoveragePills coverage={module.sourceCoverage ?? []} />
      </div>

      {/* Numéro officiel du module */}
      <div className="space-y-2 border-b border-border-light pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-text-secondary">Numéro officiel du module</span>
          {numberCorrection ? <FormateurCorrectedBadge correction={numberCorrection} /> : null}
        </div>
        <InlineCorrectionField
          key={`${numberFieldPath}:${displayNumber}`}
          id={`corr-mod-number-${moduleIndex}`}
          label="Numéro module"
          fieldPath={numberFieldPath}
          value={displayNumber}
          type="text"
          disabled={isReadOnly}
          isSaving={isBusy}
          onSave={onApplyCorrection}
        />
        <ProvenanceBadges
          references={(module.moduleNumber ?? module.code).references}
          sourcesById={sourcesById}
        />
      </div>

      {/* Titre officiel */}
      <div className="space-y-2 border-b border-border-light pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-text-secondary">Intitulé officiel</span>
          {titleCorrection ? <FormateurCorrectedBadge correction={titleCorrection} /> : null}
        </div>
        <InlineCorrectionField
          key={`${titleFieldPath}:${module.title.value}`}
          id={`corr-mod-title-${moduleIndex}`}
          label="Titre module"
          fieldPath={titleFieldPath}
          value={module.title.value}
          type="text"
          disabled={isReadOnly}
          isSaving={isBusy}
          onSave={onApplyCorrection}
        />
        <ProvenanceBadges references={module.title.references} sourcesById={sourcesById} />

        {titleConflict ? (
          <div className="rounded-md border border-status-red-border bg-status-red-light/60 p-2.5 space-y-2">
            <p className="text-xs font-medium text-status-red-fg">
              Intitulés concurrents dans les sources officielles — adoptez une valeur ou arbitrez
              dans Signalements :
            </p>
            <div className="flex flex-wrap gap-1.5">
              {titleConflict.values.map((candidate) => (
                <button
                  key={`${candidate.value}:${candidate.reference.documentVersionId}:${candidate.reference.location}`}
                  type="button"
                  disabled={isReadOnly || isBusy}
                  onClick={() => {
                    void onApplyCorrection(titleFieldPath, candidate.value);
                  }}
                  className="inline-flex min-h-7 items-center gap-1 rounded border border-border bg-surface px-2.5 py-1 text-left text-xs text-text-primary transition-colors hover:bg-primary-cobalt-light hover:text-primary-cobalt disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span>{candidate.value}</span>
                  <span className="font-mono text-[11px] text-text-muted">
                    ({formatProvenanceLabel(candidate.reference, sourcesById)})
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {/* Énoncé de la compétence (if extracted) */}
      {module.competencyStatement ? (
        <div className="space-y-1.5 border-b border-border-light pb-3">
          <p className="text-xs font-medium text-text-secondary">Énoncé officiel de compétence</p>
          <p className="text-xs text-text-primary">{module.competencyStatement.value}</p>
          <ProvenanceBadges
            references={module.competencyStatement.references}
            sourcesById={sourcesById}
          />
        </div>
      ) : null}

      {/* Durée prévue du module (jamais 0 par défaut ; valeurs concurrentes sur conflit) */}
      <div className="space-y-2 border-b border-border-light pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-text-secondary">
            Durée officielle du module
          </span>
          {hoursCorrection ? <FormateurCorrectedBadge correction={hoursCorrection} /> : null}
        </div>

        {module.plannedHours !== undefined ? (
          <>
            <InlineCorrectionField
              key={`${hoursFieldPath}:${module.plannedHours.value}`}
              id={`corr-mod-hours-${moduleIndex}`}
              label="Durée module"
              fieldPath={hoursFieldPath}
              value={module.plannedHours.value}
              type="number"
              unit="h"
              disabled={isReadOnly}
              isSaving={isBusy}
              onSave={onApplyCorrection}
            />
            <ProvenanceBadges
              references={module.plannedHours.references}
              sourcesById={sourcesById}
            />
          </>
        ) : hoursConflict ? (
          <div className="rounded-md border border-status-red-border bg-status-red-light p-3 space-y-2">
            <p className="text-xs font-medium text-status-red-fg">
              Durées officielles contradictoires : aucune valeur n'est choisie automatiquement.
              Adoptez une source officielle et documentez la décision dans Signalements.
            </p>
            <div className="flex flex-wrap gap-2">
              {hoursConflict.values.map((candidate) => (
                <button
                  key={`${candidate.value}:${candidate.reference.documentVersionId}:${candidate.reference.location}`}
                  type="button"
                  disabled={isReadOnly || isBusy}
                  onClick={() => {
                    const parsed = Number(candidate.value);
                    if (Number.isFinite(parsed)) {
                      void onApplyCorrection(hoursFieldPath, parsed);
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
          <p className="text-xs text-text-muted">
            Durée non précisée dans les sources officielles (non assimilée à 0 h).
          </p>
        )}
      </div>

      {/* Objectifs extraits du module */}
      <div className="space-y-2 border-b border-border-light pb-3">
        <p className="text-xs font-semibold text-text-secondary">
          Objectifs / Éléments de compétence ({(module.objectives ?? []).length})
        </p>
        {(module.objectives ?? []).length === 0 ? (
          <p className="text-xs text-text-muted">
            Aucun objectif extrait directement sur ce module.
          </p>
        ) : (
          <ul className="space-y-2">
            {(module.objectives ?? []).map((objective, idx) => (
              <li
                key={`mod-obj:${moduleIndex}:${idx}`}
                className="rounded border border-border-light bg-surface-secondary/30 p-2 text-xs space-y-1"
              >
                <p className="text-text-primary">{objective.value}</p>
                <ProvenanceBadges references={objective.references} sourcesById={sourcesById} />
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Compétences rattachées au module */}
      {linkedCompetencies.length > 0 ? (
        <div className="space-y-2 border-b border-border-light pb-3">
          <p className="text-xs font-semibold text-text-secondary">
            Compétences associées ({linkedCompetencies.length})
          </p>
          <ul className="space-y-2">
            {linkedCompetencies.map((comp, idx) => (
              <li
                key={`mod-comp:${comp.code.value}:${idx}`}
                className="rounded border border-border-light bg-surface-secondary/30 p-2 text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-text-primary">
                    {comp.code.value}
                  </span>
                  <OriginBadge origin={comp.origin} />
                </div>
                <p className="text-text-secondary">{comp.description.value}</p>
                <ProvenanceBadges references={comp.code.references} sourcesById={sourcesById} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Séquences rattachées */}
      {linkedSequences.length > 0 ? (
        <div className="space-y-2 border-b border-border-light pb-3">
          <p className="text-xs font-semibold text-text-secondary">
            Séquences du module ({linkedSequences.length})
          </p>
          <ul className="space-y-1.5">
            {linkedSequences.map(({ sequence, seqIndex }) => (
              <li key={`mod-seq:${seqIndex}`}>
                <button
                  type="button"
                  onClick={() => onSelectSequence(seqIndex)}
                  className="flex w-full items-center justify-between gap-2 rounded border border-border-light bg-surface-secondary/30 px-2.5 py-1.5 text-left text-xs text-text-primary transition-colors hover:bg-primary-cobalt-light hover:text-primary-cobalt"
                >
                  <span className="truncate font-medium">{sequence.title.value}</span>
                  <span className="shrink-0 font-mono text-text-muted">
                    {sequence.plannedHours !== undefined
                      ? `${sequence.plannedHours.value} h`
                      : "Durée non précisée"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Informations d'évaluation (Guide d'Évaluation + critères) */}
      <div className="space-y-2 border-b border-border-light pb-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-text-secondary">
          <ClipboardCheck className="h-3.5 w-3.5 text-primary-cobalt" aria-hidden="true" />
          <span>Informations d'évaluation</span>
        </div>

        {module.evaluationDurationHours !== undefined ? (
          <div className="rounded border border-border-light bg-surface-secondary/30 p-2.5 text-xs space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-text-secondary">
                Durée de l'évaluation (distincte du volume horaire du module)
              </span>
              <span className="font-semibold tabular-nums text-text-primary">
                {module.evaluationDurationHours.value} h
              </span>
            </div>
            <ProvenanceBadges
              references={module.evaluationDurationHours.references}
              sourcesById={sourcesById}
            />
          </div>
        ) : (
          <p className="text-xs text-text-muted">
            Aucune durée d'évaluation extraite pour ce module.
          </p>
        )}

        {linkedCriteria.length > 0 ? (
          <ul className="space-y-1.5">
            {linkedCriteria.map((criterion, idx) => (
              <li
                key={`mod-crit:${criterion.code.value}:${idx}`}
                className="rounded border border-border-light bg-surface-secondary/20 p-2 text-xs space-y-1"
              >
                <p className="text-text-primary">
                  <span className="font-mono font-semibold">{criterion.code.value}</span> —{" "}
                  {criterion.description.value}
                </p>
                <ProvenanceBadges
                  references={criterion.code.references}
                  sourcesById={sourcesById}
                />
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {/* Occurrences extraites par source (traçabilité complète de la réconciliation) */}
      {occurrences.length > 0 ? (
        <div className="space-y-2">
          <button
            type="button"
            aria-expanded={showOccurrences}
            onClick={() => setShowOccurrences((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-primary-cobalt hover:underline"
          >
            {showOccurrences ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <FileSearch className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Inspecter les occurrences par source ({occurrences.length})</span>
          </button>

          {showOccurrences ? (
            <ul className="space-y-2">
              {occurrences.map((occ) => (
                <li
                  key={occ.id}
                  className="rounded border border-border-light bg-surface-secondary/40 p-2.5 text-xs space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-text-primary">
                      {OCCURRENCE_KIND_LABELS[occ.kind]}
                    </span>
                    <ProvenanceBadges references={[occ.reference]} sourcesById={sourcesById} />
                  </div>
                  <p className="text-text-secondary">
                    Numéro source :{" "}
                    <span className="font-mono text-text-primary">
                      {occ.rawModuleNumber ?? "Non identifié"}
                    </span>
                    {occ.rawTitle ? ` · Titre source : ${occ.rawTitle}` : ""}
                    {occ.plannedHours !== undefined ? ` · Durée : ${occ.plannedHours} h` : ""}
                    {occ.evaluationHours !== undefined
                      ? ` · Évaluation : ${occ.evaluationHours} h`
                      : ""}
                  </p>
                  {occ.ambiguityReason ? (
                    <p className="text-status-red-fg">{occ.ambiguityReason}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
