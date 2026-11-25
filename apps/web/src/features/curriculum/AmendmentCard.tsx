import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitBranch,
  History,
  Lock,
  PenLine,
  Send,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type {
  AmendmentEligibility,
  AmendmentLifecycleStatus,
  CurriculumVersionSummaryDto,
  InstructorAmendmentDto,
} from "@ipa/contracts";
import { AMENDMENT_KIND_LABELS } from "./AmendmentFormPanel";
import { formatFrenchDateTime } from "./curriculum-view-model";
import { OriginBadge } from "./ProvenanceBadge";

const LIFECYCLE_LABELS: Record<AmendmentLifecycleStatus, string> = {
  draft: "Brouillon",
  in_review: "En révision",
  approved: "Approuvé",
  rejected: "Rejeté",
};

function LifecycleBadge({ status }: { status: AmendmentLifecycleStatus }) {
  if (status === "approved") {
    return (
      <span className="inline-flex items-center rounded-full border border-primary-cobalt-border bg-primary-cobalt-light px-2.5 py-0.5 text-xs font-medium text-primary-cobalt">
        {LIFECYCLE_LABELS[status]}
      </span>
    );
  }
  if (status === "rejected") {
    return (
      <span className="inline-flex items-center rounded-full border border-status-red-border bg-status-red-light px-2.5 py-0.5 text-xs font-medium text-status-red-fg">
        {LIFECYCLE_LABELS[status]}
      </span>
    );
  }
  if (status === "in_review") {
    return (
      <span className="inline-flex items-center rounded-full border border-status-yellow-border bg-status-yellow-light px-2.5 py-0.5 text-xs font-medium text-status-yellow-fg">
        {LIFECYCLE_LABELS[status]}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
      {LIFECYCLE_LABELS[status]}
    </span>
  );
}

function EligibilityBadge({
  eligibility,
  targetVersionNumber,
}: {
  eligibility: AmendmentEligibility;
  targetVersionNumber: number | null;
}) {
  if (eligibility === "usable") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-primary-cobalt-border bg-primary-cobalt-light px-2.5 py-0.5 text-xs font-medium text-primary-cobalt">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        <span>{targetVersionNumber ? `Utilisable sur v${targetVersionNumber}` : "Utilisable"}</span>
      </span>
    );
  }
  if (eligibility === "confirmation_required") {
    return (
      <span className="inline-flex items-center rounded-full border border-status-yellow-border bg-status-yellow-light px-2.5 py-0.5 text-xs font-medium text-status-yellow-fg">
        Confirmation requise
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-muted">
      Non éligible
    </span>
  );
}

interface AmendmentCardProps {
  amendment: InstructorAmendmentDto;
  groupHistory: readonly InstructorAmendmentDto[];
  hasOpenVersionInGroup: boolean;
  activeApprovedVersion: CurriculumVersionSummaryDto | null;
  highlighted: boolean;
  isBusy: boolean;
  onEditDraft: (amendment: InstructorAmendmentDto) => void;
  onCreateNewVersion: (amendment: InstructorAmendmentDto) => void;
  onSubmitForReview: (amendmentId: string) => Promise<void>;
  onApprove: (amendmentId: string, reviewNote?: string) => Promise<void>;
  onReject: (amendmentId: string, reviewNote: string) => Promise<void>;
  onConfirmCompatibility: (
    amendmentId: string,
    curriculumVersionId: string,
    note?: string,
  ) => Promise<void>;
  onRevokeCompatibility: (
    amendmentId: string,
    compatibilityId: string,
    revocationReason: string,
  ) => Promise<void>;
}

export function AmendmentCard({
  amendment,
  groupHistory,
  hasOpenVersionInGroup,
  activeApprovedVersion,
  highlighted,
  isBusy,
  onEditDraft,
  onCreateNewVersion,
  onSubmitForReview,
  onApprove,
  onReject,
  onConfirmCompatibility,
  onRevokeCompatibility,
}: AmendmentCardProps) {
  const [showRejectForm, setShowRejectForm] = useState(false);
  const [rejectNote, setRejectNote] = useState("");
  const [showApproveForm, setShowApproveForm] = useState(false);
  const [approveNote, setApproveNote] = useState("");
  const [showConfirmCompatForm, setShowConfirmCompatForm] = useState(false);
  const [compatNote, setCompatNote] = useState("");
  const [revokingCompatId, setRevokingCompatId] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [showHistory, setShowHistory] = useState(false);

  const canConfirmForActiveApproved = Boolean(
    amendment.isCurrentApproved &&
    activeApprovedVersion &&
    activeApprovedVersion.status === "approved" &&
    activeApprovedVersion.versionNumber > amendment.pinnedCurriculumVersionNumber &&
    !amendment.confirmedVersions.some(
      (c) => c.curriculumVersionId === activeApprovedVersion.id && c.isActive,
    ),
  );

  const canCreateNextVersion =
    (amendment.lifecycleStatus === "approved" || amendment.lifecycleStatus === "rejected") &&
    !hasOpenVersionInGroup;

  return (
    <article
      id={`amendment-${amendment.id}`}
      className={`rounded-lg border bg-surface p-5 shadow-xs space-y-4 ${
        highlighted ? "border-primary-cobalt ring-2 ring-primary-cobalt/20" : "border-border"
      }`}
    >
      {/* Top badges: immutable origin + lifecycle + version + eligibility */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <OriginBadge origin={amendment.origin} />
            <span className="inline-flex items-center rounded-sm border border-border bg-surface-secondary px-2 py-0.5 font-mono text-xs font-medium text-text-secondary">
              v{amendment.versionNumber}
            </span>
            <LifecycleBadge status={amendment.lifecycleStatus} />
            <EligibilityBadge
              eligibility={amendment.eligibility}
              targetVersionNumber={activeApprovedVersion?.versionNumber ?? null}
            />
            {amendment.supersededById ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-secondary px-2 py-0.5 text-[11px] text-text-muted">
                <Lock className="h-3 w-3" aria-hidden="true" />
                <span>Remplacé par une version ultérieure</span>
              </span>
            ) : null}
          </div>
          <h3 className="text-base font-semibold text-text-primary">{amendment.title}</h3>
          <p className="text-xs text-text-muted">
            {AMENDMENT_KIND_LABELS[amendment.kind]} · Visibilité :{" "}
            <strong className="text-text-secondary">
              {amendment.visibility === "apprenant" ? "Apprenants" : "Formateur uniquement"}
            </strong>{" "}
            · Créé le {formatFrenchDateTime(amendment.createdAt)}
          </p>
        </div>
      </div>

      {/* Content & reason */}
      <div className="space-y-2 text-sm text-text-secondary">
        <p className="whitespace-pre-wrap leading-relaxed text-text-primary">{amendment.content}</p>
        <p className="rounded-md border border-border-light bg-surface-secondary/40 px-3 py-2 text-xs">
          <strong className="text-text-primary">Justification :</strong> {amendment.reason}
        </p>
      </div>

      {/* Affected sessions */}
      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-text-primary">
          Séances / éléments ciblés ({amendment.affectedSessions.length})
        </p>
        <div className="flex flex-wrap gap-1.5">
          {amendment.affectedSessions.map((ref, idx) => (
            <span
              key={`${ref.scopeType}:${ref.moduleCode}:${ref.sequenceCode ?? ""}:${ref.seanceTitle ?? ""}:${idx}`}
              className="inline-flex items-center gap-1 rounded-sm border border-border bg-surface-secondary px-2 py-0.5 font-mono text-xs text-text-secondary"
            >
              [{ref.label}]
            </span>
          ))}
        </div>
      </div>

      {/* Distinct Pinned Version vs Confirmed Compatible Versions */}
      <div className="grid grid-cols-1 gap-3 rounded-md border border-border bg-surface-secondary/30 p-3 text-xs md:grid-cols-2">
        <div className="space-y-1">
          <p className="font-semibold text-text-primary">Version officielle épinglée (création)</p>
          <p className="text-text-secondary">
            Version officielle{" "}
            <strong className="font-mono text-text-primary">
              v{amendment.pinnedCurriculumVersionNumber}
            </strong>{" "}
            (
            {amendment.pinnedCurriculumVersionStatus === "approved"
              ? "Approuvée"
              : amendment.pinnedCurriculumVersionStatus === "superseded"
                ? "Remplacée"
                : "Brouillon"}
            ) — épinglage immuable
          </p>
          {amendment.reviewedAt ? (
            <p className="text-text-muted">
              Décision enregistrée le {formatFrenchDateTime(amendment.reviewedAt)}
              {amendment.reviewNote ? ` — « ${amendment.reviewNote} »` : ""}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <p className="font-semibold text-text-primary">
            Compatibilités confirmées ultérieurement ({amendment.confirmedVersions.length})
          </p>
          {amendment.confirmedVersions.length === 0 ? (
            <p className="text-text-muted">
              Aucune confirmation de compatibilité enregistrée pour une version officielle
              postérieure.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {amendment.confirmedVersions.map((compat) => (
                <li
                  key={compat.id}
                  className="rounded border border-border bg-surface p-2 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-text-primary">
                      v{compat.curriculumVersionNumber}
                    </span>
                    {compat.isActive ? (
                      <span className="inline-flex items-center rounded-full border border-primary-cobalt-border bg-primary-cobalt-light px-2 py-0.5 text-[11px] font-medium text-primary-cobalt">
                        Active
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full border border-status-red-border bg-status-red-light px-2 py-0.5 text-[11px] font-medium text-status-red-fg">
                        Révoquée (historique conservé)
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-text-muted">
                    Confirmée le {formatFrenchDateTime(compat.confirmedAt)}
                    {compat.note ? ` · ${compat.note}` : ""}
                  </p>
                  {compat.revokedAt ? (
                    <p className="text-[11px] text-status-red-fg">
                      Révoquée le {formatFrenchDateTime(compat.revokedAt)} — motif :{" "}
                      {compat.revocationReason}
                    </p>
                  ) : null}

                  {compat.isActive ? (
                    revokingCompatId === compat.id ? (
                      <div className="mt-1.5 space-y-1.5 border-t border-border-light pt-1.5">
                        <label
                          htmlFor={`revoke-reason-${compat.id}`}
                          className="block text-[11px] font-medium text-text-primary"
                        >
                          Motif de révocation (obligatoire)
                        </label>
                        <input
                          id={`revoke-reason-${compat.id}`}
                          type="text"
                          value={revokeReason}
                          onChange={(e) => setRevokeReason(e.target.value)}
                          placeholder="Expliquez pourquoi cet amendement n'est plus compatible…"
                          className="h-8 w-full rounded border border-border bg-surface px-2 text-xs text-text-primary outline-none focus:ring-2 focus:ring-primary-cobalt"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy || revokeReason.trim().length === 0}
                            onClick={() => {
                              void onRevokeCompatibility(
                                amendment.id,
                                compat.id,
                                revokeReason.trim(),
                              )
                                .then(() => {
                                  setRevokingCompatId(null);
                                  setRevokeReason("");
                                })
                                .catch(() => {
                                  // Server error is displayed by the parent workspace alert banner.
                                });
                            }}
                            className="h-7 rounded border border-status-red-border bg-surface px-2.5 text-[11px] font-medium text-status-red-fg hover:bg-status-red-light disabled:opacity-60"
                          >
                            Confirmer la révocation
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRevokingCompatId(null);
                              setRevokeReason("");
                            }}
                            className="h-7 rounded border border-border bg-surface px-2.5 text-[11px] text-text-secondary hover:bg-surface-secondary"
                          >
                            Annuler
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setRevokingCompatId(compat.id);
                          setRevokeReason("");
                        }}
                        className="mt-1 text-[11px] font-medium text-status-red-fg hover:underline disabled:opacity-60"
                      >
                        Révoquer la compatibilité
                      </button>
                    )
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Valid-only lifecycle & compatibility actions */}
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        {amendment.lifecycleStatus === "draft" ? (
          <>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onEditDraft(amendment)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary disabled:opacity-60"
            >
              <PenLine className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Modifier le brouillon</span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                void onSubmitForReview(amendment.id).catch(() => {
                  // Server error is displayed by the parent workspace alert banner.
                });
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-white shadow-xs hover:bg-primary-cobalt-hover disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Soumettre pour révision</span>
            </button>
          </>
        ) : null}

        {amendment.lifecycleStatus === "in_review" ? (
          <>
            {amendment.canApprove ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  setShowApproveForm((prev) => !prev);
                  setShowRejectForm(false);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-white shadow-xs hover:bg-primary-cobalt-hover disabled:opacity-60"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Approuver l'amendement</span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-status-yellow-border bg-status-yellow-light px-2.5 py-1 text-xs text-status-yellow-fg">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  Approbation verrouillée tant que la version officielle v
                  {amendment.pinnedCurriculumVersionNumber} n'est pas approuvée
                </span>
              </span>
            )}
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                setShowRejectForm((prev) => !prev);
                setShowApproveForm(false);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-status-red-border bg-surface px-3 text-xs font-medium text-status-red-fg hover:bg-status-red-light disabled:opacity-60"
            >
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Rejeter</span>
            </button>
          </>
        ) : null}

        {canCreateNextVersion ? (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onCreateNewVersion(amendment)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary disabled:opacity-60"
          >
            <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Créer une nouvelle version (v{amendment.versionNumber + 1})</span>
          </button>
        ) : null}

        {canConfirmForActiveApproved && activeApprovedVersion ? (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => setShowConfirmCompatForm((prev) => !prev)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-white shadow-xs hover:bg-primary-cobalt-hover disabled:opacity-60"
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Confirmer la compatibilité avec v{activeApprovedVersion.versionNumber}</span>
          </button>
        ) : null}

        {groupHistory.length > 1 ? (
          <button
            type="button"
            aria-expanded={showHistory}
            onClick={() => setShowHistory((prev) => !prev)}
            className="ml-auto inline-flex h-8 items-center gap-1 text-xs font-medium text-text-secondary hover:text-text-primary"
          >
            {showHistory ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Historique du groupe ({groupHistory.length} versions)</span>
          </button>
        ) : null}
      </div>

      {/* Inline approve form */}
      {showApproveForm && amendment.canApprove ? (
        <div className="space-y-2 rounded-md border border-border bg-surface-secondary/40 p-3 text-xs">
          <label
            htmlFor={`approve-note-${amendment.id}`}
            className="block font-medium text-text-primary"
          >
            Note de validation (optionnelle)
          </label>
          <input
            id={`approve-note-${amendment.id}`}
            type="text"
            value={approveNote}
            onChange={(e) => setApproveNote(e.target.value)}
            placeholder="Ex. : Validé pour l'atelier Maintenance."
            className="h-8 w-full rounded border border-border bg-surface px-2.5 text-xs text-text-primary outline-none focus:ring-2 focus:ring-primary-cobalt"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                void onApprove(amendment.id, approveNote)
                  .then(() => {
                    setShowApproveForm(false);
                    setApproveNote("");
                  })
                  .catch(() => {
                    // Server error is displayed by the parent workspace alert banner.
                  });
              }}
              className="h-8 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-white hover:bg-primary-cobalt-hover disabled:opacity-60"
            >
              Confirmer l'approbation
            </button>
            <button
              type="button"
              onClick={() => setShowApproveForm(false)}
              className="h-8 rounded-md border border-border bg-surface px-3 text-xs text-text-secondary hover:bg-surface-secondary"
            >
              Annuler
            </button>
          </div>
        </div>
      ) : null}

      {/* Inline reject form (mandatory reason) */}
      {showRejectForm && amendment.lifecycleStatus === "in_review" ? (
        <div className="space-y-2 rounded-md border border-status-red-border bg-status-red-light/40 p-3 text-xs">
          <label
            htmlFor={`reject-note-${amendment.id}`}
            className="block font-medium text-status-red-fg"
          >
            Motif de rejet (obligatoire)
          </label>
          <input
            id={`reject-note-${amendment.id}`}
            type="text"
            value={rejectNote}
            onChange={(e) => setRejectNote(e.target.value)}
            placeholder="Indiquez pourquoi cet amendement est rejeté…"
            className="h-8 w-full rounded border border-border bg-surface px-2.5 text-xs text-text-primary outline-none focus:ring-2 focus:ring-primary-cobalt"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isBusy || rejectNote.trim().length === 0}
              onClick={() => {
                void onReject(amendment.id, rejectNote.trim())
                  .then(() => {
                    setShowRejectForm(false);
                    setRejectNote("");
                  })
                  .catch(() => {
                    // Server error is displayed by the parent workspace alert banner.
                  });
              }}
              className="h-8 rounded-md border border-status-red-border bg-surface px-3 text-xs font-medium text-status-red-fg hover:bg-status-red-light disabled:opacity-60"
            >
              Confirmer le rejet
            </button>
            <button
              type="button"
              onClick={() => setShowRejectForm(false)}
              className="h-8 rounded-md border border-border bg-surface px-3 text-xs text-text-secondary hover:bg-surface-secondary"
            >
              Annuler
            </button>
          </div>
        </div>
      ) : null}

      {/* Inline compatibility confirmation form */}
      {showConfirmCompatForm && canConfirmForActiveApproved && activeApprovedVersion ? (
        <div className="space-y-2 rounded-md border border-primary-cobalt-border bg-primary-cobalt-light/40 p-3 text-xs">
          <p className="font-medium text-text-primary">
            Confirmer explicitement la compatibilité avec la version officielle v
            {activeApprovedVersion.versionNumber}
          </p>
          <label htmlFor={`compat-note-${amendment.id}`} className="block text-text-secondary">
            Note de vérification (optionnelle)
          </label>
          <input
            id={`compat-note-${amendment.id}`}
            type="text"
            value={compatNote}
            onChange={(e) => setCompatNote(e.target.value)}
            placeholder="Ex. : Contenu vérifié cohérent avec la mise à jour officielle."
            className="h-8 w-full rounded border border-border bg-surface px-2.5 text-xs text-text-primary outline-none focus:ring-2 focus:ring-primary-cobalt"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                void onConfirmCompatibility(amendment.id, activeApprovedVersion.id, compatNote)
                  .then(() => {
                    setShowConfirmCompatForm(false);
                    setCompatNote("");
                  })
                  .catch(() => {
                    // Server error is displayed by the parent workspace alert banner.
                  });
              }}
              className="h-8 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-white hover:bg-primary-cobalt-hover disabled:opacity-60"
            >
              Valider la compatibilité pour v{activeApprovedVersion.versionNumber}
            </button>
            <button
              type="button"
              onClick={() => setShowConfirmCompatForm(false)}
              className="h-8 rounded-md border border-border bg-surface px-3 text-xs text-text-secondary hover:bg-surface-secondary"
            >
              Annuler
            </button>
          </div>
        </div>
      ) : null}

      {/* Group version history */}
      {showHistory && groupHistory.length > 1 ? (
        <div className="rounded-md border border-border bg-surface-secondary/30 p-3 text-xs space-y-1.5">
          <p className="font-semibold text-text-primary">
            Versions enregistrées dans ce groupe d'amendement
          </p>
          <ul className="space-y-1.5">
            {groupHistory.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-surface px-2.5 py-1.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-text-primary">
                    v{item.versionNumber}
                  </span>
                  <LifecycleBadge status={item.lifecycleStatus} />
                  <span className="text-text-secondary">{item.title}</span>
                </div>
                <span className="font-mono text-[11px] text-text-muted">
                  Épinglé à v{item.pinnedCurriculumVersionNumber} ·{" "}
                  {formatFrenchDateTime(item.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </article>
  );
}
