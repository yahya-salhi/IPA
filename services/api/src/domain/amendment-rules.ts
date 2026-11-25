import {
  normalizeModuleNumber,
  type AffectedSessionRef,
  type AmendmentEligibility,
  type AmendmentLifecycleStatus,
  type CurriculumProposal,
  type CurriculumVersionDiff,
  type CurriculumVersionStatus,
} from "@ipa/contracts";
import {
  buildModuleKeyResolver,
  canonicalModuleKey,
  canonicalModuleKeyFromCode,
  canonicalSeanceKey,
  canonicalSequenceKey,
} from "./curriculum-diff.js";

export type AffectedSessionValidationError = {
  field: string;
  message: string;
};

export interface AmendmentEligibilityInput {
  lifecycleStatus: AmendmentLifecycleStatus;
  supersededById: string | null;
  pinnedCurriculumVersionId: string;
  targetCurriculumVersionId: string | null;
  targetCurriculumVersionStatus: CurriculumVersionStatus | null;
  targetCurriculumVersionNumber: number | null;
  pinnedCurriculumVersionNumber: number;
  hasActiveCompatibilityForTarget: boolean;
}

export interface AmendmentEligibilityResult {
  eligibility: AmendmentEligibility;
  enrichmentCompatibilityConfirmed: boolean;
  canApprove: boolean;
  isCurrentApproved: boolean;
}

/**
 * Pure Spec4 §3.5 / D-12 / D-13 rule:
 * - A draft amendment may be created on draft or approved (never superseded).
 * - An amendment can transition to approved ONLY when lifecycleStatus === 'in_review'
 *   AND its pinned official curriculum version is currently 'approved'.
 * - Eligibility for a target official version V requires:
 *   - V is 'approved'
 *   - amendment is current approved (lifecycleStatus === 'approved' && supersededById === null)
 *   - either pinned to V (usable) OR has an active unrevoked compatibility confirmation for V (usable)
 *   - if V is a strictly later approved version without active confirmation -> 'confirmation_required'
 *   - otherwise -> 'not_eligible'
 */
export function evaluateAmendmentEligibility(
  input: AmendmentEligibilityInput,
  pinnedVersionStatus: CurriculumVersionStatus,
): AmendmentEligibilityResult {
  const isCurrentApproved = input.lifecycleStatus === "approved" && input.supersededById === null;
  const canApprove = input.lifecycleStatus === "in_review" && pinnedVersionStatus === "approved";

  if (
    !isCurrentApproved ||
    !input.targetCurriculumVersionId ||
    input.targetCurriculumVersionStatus !== "approved" ||
    input.targetCurriculumVersionNumber === null
  ) {
    return {
      eligibility: "not_eligible",
      enrichmentCompatibilityConfirmed: false,
      canApprove,
      isCurrentApproved,
    };
  }

  if (input.pinnedCurriculumVersionId === input.targetCurriculumVersionId) {
    return {
      eligibility: "usable",
      enrichmentCompatibilityConfirmed: false,
      canApprove,
      isCurrentApproved,
    };
  }

  if (input.targetCurriculumVersionNumber > input.pinnedCurriculumVersionNumber) {
    if (input.hasActiveCompatibilityForTarget) {
      return {
        eligibility: "usable",
        enrichmentCompatibilityConfirmed: true,
        canApprove,
        isCurrentApproved,
      };
    }
    return {
      eligibility: "confirmation_required",
      enrichmentCompatibilityConfirmed: false,
      canApprove,
      isCurrentApproved,
    };
  }

  return {
    eligibility: "not_eligible",
    enrichmentCompatibilityConfirmed: false,
    canApprove,
    isCurrentApproved,
  };
}

export function canCreateAmendmentOnVersionStatus(status: CurriculumVersionStatus): boolean {
  return status === "draft" || status === "approved";
}

export function canEditAmendmentInPlace(status: AmendmentLifecycleStatus): boolean {
  return status === "draft";
}

export function canSubmitAmendmentForReview(status: AmendmentLifecycleStatus): boolean {
  return status === "draft";
}

export function canTransitionAmendmentToApproved(
  amendmentStatus: AmendmentLifecycleStatus,
  pinnedVersionStatus: CurriculumVersionStatus,
): { ok: true } | { ok: false; message: string } {
  if (amendmentStatus !== "in_review") {
    return {
      ok: false,
      message: "Seul un amendement soumis en révision peut être approuvé.",
    };
  }
  if (pinnedVersionStatus !== "approved") {
    return {
      ok: false,
      message:
        "Impossible d'approuver cet amendement tant que sa version officielle épinglée n'est pas actuellement approuvée.",
    };
  }
  return { ok: true };
}

export function canTransitionAmendmentToRejected(
  amendmentStatus: AmendmentLifecycleStatus,
): boolean {
  return amendmentStatus === "in_review";
}

export function canCreateNewVersionFromAmendment(
  amendmentStatus: AmendmentLifecycleStatus,
): boolean {
  return amendmentStatus === "approved" || amendmentStatus === "rejected";
}

export function canConfirmCompatibility(params: {
  amendmentStatus: AmendmentLifecycleStatus;
  supersededById: string | null;
  pinnedVersionNumber: number;
  targetVersionStatus: CurriculumVersionStatus;
  targetVersionNumber: number;
}): { ok: true } | { ok: false; message: string } {
  if (params.amendmentStatus !== "approved" || params.supersededById !== null) {
    return {
      ok: false,
      message:
        "Seule la version approuvée courante d'un amendement peut recevoir une confirmation de compatibilité.",
    };
  }
  if (params.targetVersionStatus !== "approved") {
    return {
      ok: false,
      message: "La compatibilité ne peut être confirmée qu'avec une version officielle approuvée.",
    };
  }
  if (params.targetVersionNumber <= params.pinnedVersionNumber) {
    return {
      ok: false,
      message:
        "La version officielle cible doit être strictement postérieure à la version d'origine épinglée.",
    };
  }
  return { ok: true };
}

function normalizeUpper(value: string): string {
  return value.trim().replace(/\s+/g, " ").toUpperCase();
}

/**
 * Validates that every affected_sessions reference resolves to an actual module,
 * sequence, or séance in the pinned official curriculum proposal snapshot.
 */
export function validateAffectedSessionsAgainstProposal(
  affectedSessions: readonly AffectedSessionRef[],
  proposal: CurriculumProposal,
): AffectedSessionValidationError[] {
  const errors: AffectedSessionValidationError[] = [];

  const moduleKeys = new Set<string>();
  for (const mod of proposal.modules) {
    moduleKeys.add(canonicalModuleKey(mod));
    moduleKeys.add(`module:${normalizeUpper(mod.code.value)}`);
    if (mod.moduleNumber) {
      moduleKeys.add(`module:${normalizeUpper(mod.moduleNumber.value)}`);
    }
  }

  const resolveModuleKey = buildModuleKeyResolver(proposal.modules);
  const sequenceKeys = new Set<string>();
  const seanceKeys = new Set<string>();
  for (const seq of proposal.sequences) {
    const seqKey = canonicalSequenceKey(seq, resolveModuleKey);
    sequenceKeys.add(seqKey);
    const rawSeqKey = `module:${normalizeUpper(seq.moduleCode.value)}|sequence:${normalizeUpper(seq.code.value)}`;
    sequenceKeys.add(rawSeqKey);

    for (const seance of seq.seances) {
      seanceKeys.add(canonicalSeanceKey(seqKey, seance.title.value, 0));
      seanceKeys.add(`${rawSeqKey}|seance:${normalizeUpper(seance.title.value)}`);
    }
  }

  for (const [index, ref] of affectedSessions.entries()) {
    const modKeyNorm = canonicalModuleKeyFromCode(ref.moduleCode, ref.normalizedModuleNumber);
    const modKeyRaw = `module:${normalizeUpper(ref.moduleCode)}`;
    const hasModule = moduleKeys.has(modKeyNorm) || moduleKeys.has(modKeyRaw);
    if (!hasModule) {
      errors.push({
        field: `affectedSessions[${index}].moduleCode`,
        message: `Le module « ${ref.moduleCode} » n'existe pas dans la version de curriculum épinglée.`,
      });
      continue;
    }

    if (ref.scopeType === "module") {
      continue;
    }

    const seqCode = ref.sequenceCode ? normalizeUpper(ref.sequenceCode) : "";
    const seqKeyNorm = `${modKeyNorm}|sequence:${seqCode}`;
    const seqKeyRaw = `${modKeyRaw}|sequence:${seqCode}`;
    const hasSequence = sequenceKeys.has(seqKeyNorm) || sequenceKeys.has(seqKeyRaw);
    if (!hasSequence) {
      errors.push({
        field: `affectedSessions[${index}].sequenceCode`,
        message: `La séquence « ${ref.sequenceCode ?? ""} » n'existe pas sous le module « ${ref.moduleCode} » dans la version épinglée.`,
      });
      continue;
    }

    if (ref.scopeType === "sequence") {
      continue;
    }

    const seanceTitle = ref.seanceTitle ?? "";
    const sKeyNorm = canonicalSeanceKey(seqKeyNorm, seanceTitle, 0);
    const sKeyRaw = `${seqKeyRaw}|seance:${normalizeUpper(seanceTitle)}`;
    if (!seanceKeys.has(sKeyNorm) && !seanceKeys.has(sKeyRaw)) {
      errors.push({
        field: `affectedSessions[${index}].seanceTitle`,
        message: `La séance « ${seanceTitle} » n'existe pas dans la séquence « ${ref.sequenceCode ?? ""} » de la version épinglée.`,
      });
    }
  }

  return errors;
}

/**
 * Maps an affectedSessionRef to its canonical structural diff key so we can report
 * directly impacted structural changes during version progression.
 */
export function canonicalAffectedSessionKey(ref: AffectedSessionRef): string {
  const normMod = ref.normalizedModuleNumber ?? normalizeModuleNumber(ref.moduleCode) ?? undefined;
  const modKey = canonicalModuleKeyFromCode(ref.moduleCode, normMod);
  if (ref.scopeType === "module") return modKey;
  const seqKey = `${modKey}|sequence:${normalizeUpper(ref.sequenceCode ?? "")}`;
  if (ref.scopeType === "sequence") return seqKey;
  return canonicalSeanceKey(seqKey, ref.seanceTitle ?? "", 0);
}

/**
 * Finds structural changes in a curriculum diff that directly overlap an amendment's affectedSessions.
 */
export function findDirectlyImpactedStructuralKeys(
  affectedSessions: readonly AffectedSessionRef[],
  diff: CurriculumVersionDiff,
): string[] {
  const impacted = new Set<string>();
  const changedKeys = new Set<string>([
    ...diff.modules
      .filter((m) => m.changeKind === "modified" || m.changeKind === "removed")
      .map((m) => m.key),
    ...diff.sequences
      .filter((s) => s.changeKind === "modified" || s.changeKind === "removed")
      .map((s) => s.key),
    ...diff.seances
      .filter((s) => s.changeKind === "modified" || s.changeKind === "removed")
      .map((s) => s.key),
  ]);

  for (const ref of affectedSessions) {
    const normMod =
      ref.normalizedModuleNumber ?? normalizeModuleNumber(ref.moduleCode) ?? undefined;
    const modKey = canonicalModuleKeyFromCode(ref.moduleCode, normMod);
    if (changedKeys.has(modKey)) impacted.add(modKey);

    if (ref.scopeType === "sequence" || ref.scopeType === "seance") {
      const seqKey = `${modKey}|sequence:${normalizeUpper(ref.sequenceCode ?? "")}`;
      if (changedKeys.has(seqKey)) impacted.add(seqKey);

      if (ref.scopeType === "seance") {
        const seanceKey = canonicalSeanceKey(seqKey, ref.seanceTitle ?? "", 0);
        if (changedKeys.has(seanceKey)) impacted.add(seanceKey);
      }
    }
  }

  return Array.from(impacted).sort();
}
