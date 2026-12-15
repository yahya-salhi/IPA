import { useState } from "react";
import { AlertTriangle, CheckCircle2, Lock, XCircle } from "lucide-react";
import type { CurriculumIssue, CurriculumProposal, SourceDocument } from "@ipa/contracts";
import {
  DOCUMENTABLE_WARNING_CODES,
  formatFrenchDateTime,
  formatProvenanceLabel,
  partitionCurriculumIssues,
  RESOLVABLE_ISSUE_CODES,
} from "./curriculum-view-model";
import { ProvenanceBadges } from "./ProvenanceBadge";

interface CurriculumIssuesPanelProps {
  proposal: CurriculumProposal;
  issues: readonly CurriculumIssue[];
  sourcesById: ReadonlyMap<string, SourceDocument>;
  isReadOnly: boolean;
  isBusy: boolean;
  onResolveIssue: (issueId: string, decision: string) => Promise<void>;
  onSelectOfficialTotalCandidate: (value: number) => Promise<void>;
  onAdoptConflictCandidate?: (fieldPath: string, value: string | number) => Promise<void>;
}

function ConflictResolutionForm({
  issue,
  disabled,
  isBusy,
  buttonLabel,
  onSubmit,
}: {
  issue: CurriculumIssue;
  disabled: boolean;
  isBusy: boolean;
  buttonLabel: string;
  onSubmit: (issueId: string, decision: string) => Promise<void>;
}) {
  const [decision, setDecision] = useState(issue.resolution?.decision ?? "");
  const [localError, setLocalError] = useState<string | null>(null);
  const issueId = issue.id;

  if (!issueId) {
    return null;
  }

  async function handleSave() {
    const trimmed = decision.trim();
    if (!trimmed) {
      setLocalError("La décision documentée est obligatoire.");
      return;
    }
    setLocalError(null);
    await onSubmit(issueId!, trimmed);
  }

  return (
    <div className="mt-2.5 space-y-2 border-t border-border-light pt-2.5">
      <label
        htmlFor={`issue-decision-${issueId}`}
        className="block text-xs font-medium text-text-primary"
      >
        Décision documentée du Formateur
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id={`issue-decision-${issueId}`}
          type="text"
          disabled={disabled || isBusy}
          placeholder="Ex. : Le Programme d'études officiel fait foi sur ce point."
          value={decision}
          onChange={(event) => setDecision(event.target.value)}
          className="h-9 flex-1 rounded-md border border-border bg-surface px-3 text-xs text-text-primary placeholder:text-text-muted outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt disabled:bg-surface-secondary"
        />
        <button
          type="button"
          disabled={disabled || isBusy}
          onClick={() => {
            void handleSave();
          }}
          className="h-9 shrink-0 rounded-md bg-primary-cobalt px-3.5 text-xs font-medium text-white shadow-xs transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {buttonLabel}
        </button>
      </div>
      {localError ? <p className="text-xs text-status-red-fg">{localError}</p> : null}
    </div>
  );
}

export function CurriculumIssuesPanel({
  proposal,
  issues,
  sourcesById,
  isReadOnly,
  isBusy,
  onResolveIssue,
  onSelectOfficialTotalCandidate,
  onAdoptConflictCandidate,
}: CurriculumIssuesPanelProps) {
  const { openBlockers, resolvedBlockers, warnings } = partitionCurriculumIssues(issues);

  return (
    <div className="space-y-5">
      {/* Blocages ouverts */}
      <section aria-label="Blocages ouverts" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-text-primary">
            Blocages ouverts ({openBlockers.length})
          </h3>
          <span className="text-xs text-text-muted">Aucun contournement possible</span>
        </div>

        {openBlockers.length === 0 ? (
          <div className="rounded-md border border-border bg-surface-secondary/50 p-3 text-xs text-text-secondary">
            Aucun blocage ouvert sur cette révision.
          </div>
        ) : (
          <ul className="space-y-3">
            {openBlockers.map((issue) => {
              const conflict = proposal.conflicts.find((c) => c.fieldPath === issue.fieldPath);
              const isApprovedTotalsConflict =
                issue.code === "unresolved_conflict" && issue.fieldPath === "approvedTotalsHours";
              const isModuleConflict =
                issue.code === "unresolved_conflict" &&
                conflict !== undefined &&
                !isApprovedTotalsConflict &&
                Boolean(onAdoptConflictCandidate);
              const isNumericModuleConflict = /\.plannedHours$/.test(issue.fieldPath);
              const isResolvable = RESOLVABLE_ISSUE_CODES.has(issue.code) && Boolean(issue.id);

              return (
                <li
                  key={issue.id ?? `${issue.code}:${issue.fieldPath}`}
                  className="rounded-md border border-status-red-border bg-status-red-light p-3.5 text-xs text-status-red-fg space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Bloquant · {issue.code}</span>
                    </span>
                    <span className="rounded-sm border border-status-red-border bg-surface px-2 py-0.5 font-mono text-xs text-text-primary">
                      {issue.fieldPath}
                    </span>
                  </div>

                  <p className="text-status-red-fg">{issue.message}</p>

                  {issue.references.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium">Références :</span>
                      <ProvenanceBadges references={issue.references} sourcesById={sourcesById} />
                    </div>
                  ) : null}

                  {issue.competingReferences.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium">Sources en concurrence :</span>
                      <ProvenanceBadges
                        references={issue.competingReferences}
                        sourcesById={sourcesById}
                      />
                    </div>
                  ) : null}

                  {isApprovedTotalsConflict && conflict ? (
                    <div className="rounded-md border border-border bg-surface p-2.5 text-text-primary space-y-2">
                      <p className="font-medium text-xs">
                        Choisir le total officiel issu d'une source (conserve sa provenance) :
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {conflict.values.map((candidate) => (
                          <button
                            key={`${candidate.value}:${candidate.reference.documentVersionId}:${candidate.reference.location}`}
                            type="button"
                            disabled={isReadOnly || isBusy}
                            onClick={() => {
                              const parsed = Number(candidate.value);
                              if (Number.isFinite(parsed)) {
                                void onSelectOfficialTotalCandidate(parsed);
                              }
                            }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface-secondary px-3 text-xs font-medium text-text-primary transition-colors hover:bg-primary-cobalt-light hover:text-primary-cobalt disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <span>Retenir {candidate.value} h</span>
                            <span className="font-mono text-text-muted">
                              ({formatProvenanceLabel(candidate.reference, sourcesById)})
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {isModuleConflict && conflict && onAdoptConflictCandidate ? (
                    <div className="rounded-md border border-border bg-surface p-2.5 text-text-primary space-y-2">
                      <p className="font-medium text-xs">
                        Valeurs concurrentes issues des sources officielles :
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {conflict.values.map((candidate) => (
                          <button
                            key={`${candidate.value}:${candidate.reference.documentVersionId}:${candidate.reference.location}`}
                            type="button"
                            disabled={isReadOnly || isBusy}
                            onClick={() => {
                              const nextValue = isNumericModuleConflict
                                ? Number(candidate.value)
                                : candidate.value;
                              if (
                                !isNumericModuleConflict ||
                                (typeof nextValue === "number" && Number.isFinite(nextValue))
                              ) {
                                void onAdoptConflictCandidate(issue.fieldPath, nextValue);
                              }
                            }}
                            className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-border bg-surface-secondary px-3 py-1 text-left text-xs font-medium text-text-primary transition-colors hover:bg-primary-cobalt-light hover:text-primary-cobalt disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <span>
                              Retenir{" "}
                              {isNumericModuleConflict ? `${candidate.value} h` : candidate.value}
                            </span>
                            <span className="font-mono text-text-muted">
                              ({formatProvenanceLabel(candidate.reference, sourcesById)})
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {isResolvable ? (
                    <div className="rounded-md border border-border bg-surface p-2.5 text-text-primary">
                      <ConflictResolutionForm
                        issue={issue}
                        disabled={isReadOnly}
                        isBusy={isBusy}
                        buttonLabel="Enregistrer la résolution"
                        onSubmit={onResolveIssue}
                      />
                    </div>
                  ) : (
                    <p className="flex items-center gap-1.5 text-xs font-medium">
                      <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        Blocage déterministe ou structurel : corrigez les données ou remplacez la
                        source concernée (aucun arbitrage textuel possible).
                      </span>
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Avertissements non bloquants */}
      <section aria-label="Avertissements non bloquants" className="space-y-3">
        <h3 className="text-sm font-semibold text-text-primary">
          Avertissements non bloquants ({warnings.length})
        </h3>

        {warnings.length === 0 ? (
          <p className="text-xs text-text-muted">Aucun avertissement sur cette révision.</p>
        ) : (
          <ul className="space-y-2.5">
            {warnings.map((warning) => {
              const canDocumentNote =
                DOCUMENTABLE_WARNING_CODES.has(warning.code) && Boolean(warning.id);
              return (
                <li
                  key={warning.id ?? `${warning.code}:${warning.fieldPath}`}
                  className="rounded-md border border-status-yellow-border bg-status-yellow-light p-3.5 text-xs text-status-yellow-fg space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Avertissement non bloquant · {warning.code}</span>
                    </span>
                    <span className="rounded-sm border border-status-yellow-border bg-surface px-2 py-0.5 font-mono text-xs text-text-primary">
                      {warning.fieldPath}
                    </span>
                  </div>
                  <p>{warning.message}</p>
                  {warning.references.length > 0 ? (
                    <ProvenanceBadges references={warning.references} sourcesById={sourcesById} />
                  ) : null}
                  {warning.resolution ? (
                    <p className="rounded border border-status-yellow-border bg-surface px-2.5 py-1.5 text-text-primary">
                      Note enregistrée : <strong>{warning.resolution.decision}</strong>
                    </p>
                  ) : null}
                  {canDocumentNote ? (
                    <div className="rounded-md border border-border bg-surface p-2.5 text-text-primary">
                      <ConflictResolutionForm
                        issue={warning}
                        disabled={isReadOnly}
                        isBusy={isBusy}
                        buttonLabel="Enregistrer une note"
                        onSubmit={onResolveIssue}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Conflits déjà arbitrés */}
      {resolvedBlockers.length > 0 ? (
        <section aria-label="Conflits résolus" className="space-y-2">
          <h3 className="text-sm font-semibold text-text-primary">
            Conflits résolus ({resolvedBlockers.length})
          </h3>
          <ul className="space-y-2">
            {resolvedBlockers.map((issue) => (
              <li
                key={issue.id ?? `${issue.code}:${issue.fieldPath}`}
                className="rounded-md border border-border bg-surface-secondary/50 p-3 text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-medium text-text-primary">
                    <CheckCircle2 className="h-3.5 w-3.5 text-primary-cobalt" aria-hidden="true" />
                    <span>{issue.fieldPath}</span>
                  </span>
                  {issue.resolution ? (
                    <span className="text-text-muted">
                      Décidé le {formatFrenchDateTime(issue.resolution.decidedAt)}
                    </span>
                  ) : null}
                </div>
                {issue.resolution ? (
                  <p className="text-text-secondary">{issue.resolution.decision}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
