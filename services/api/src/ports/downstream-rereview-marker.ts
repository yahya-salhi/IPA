import { and, eq, isNull } from "drizzle-orm";
import type { CurriculumVersionDiff, ReReviewTargetType } from "@ipa/contracts";
import type { Db } from "../db/client.js";
import { amendmentVersionCompatibilities, instructorAmendments } from "../db/schema.js";
import { findDirectlyImpactedStructuralKeys } from "../domain/amendment-rules.js";

export type ApiTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface CurriculumTransitionContext {
  subjectId: string;
  fromVersionId: string;
  fromVersionNumber: number;
  toVersionId: string;
  toVersionNumber: number;
  actorId: string;
  scopePolicy: "future_sessions_only";
  diff: CurriculumVersionDiff;
}

export interface ReReviewFlagDraft {
  targetType: ReReviewTargetType;
  targetId: string | null;
  targetKey: string;
  changeSummary: string;
  diffDetails: Record<string, unknown>;
}

/**
 * Typed port invoked inside approveCurriculumVersion's locked DB transaction whenever
 * a new official curriculum version supersedes a previously approved version.
 *
 * Ticket 05 ships only the real markers for entities that exist today (structural
 * modules/sequences/séances and instructor_amendments). Tickets 08–12 register
 * their own real markers (session_templates, artifacts) once those domain models exist.
 */
export interface DownstreamReReviewMarker {
  readonly name: string;
  collectFlags(tx: ApiTransaction, ctx: CurriculumTransitionContext): Promise<ReReviewFlagDraft[]>;
}

/**
 * Real Ticket 05 marker: flags ONLY modified or removed modules, sequences, and séances
 * for future-session re-review. Unchanged items and pure additions are never flagged.
 */
export const structuralFutureSessionMarker: DownstreamReReviewMarker = {
  name: "structural_future_sessions",
  async collectFlags(_tx, ctx): Promise<ReReviewFlagDraft[]> {
    const flags: ReReviewFlagDraft[] = [];

    for (const mod of ctx.diff.modules) {
      if (mod.changeKind !== "modified" && mod.changeKind !== "removed") continue;
      flags.push({
        targetType: "module",
        targetId: null,
        targetKey: mod.key,
        changeSummary:
          mod.changeKind === "removed"
            ? `Module retiré entre v${ctx.fromVersionNumber} et v${ctx.toVersionNumber} : ${mod.label}`
            : `Module modifié entre v${ctx.fromVersionNumber} et v${ctx.toVersionNumber} : ${mod.label}`,
        diffDetails: {
          changeKind: mod.changeKind,
          label: mod.label,
          changedFields: mod.changedFields,
        },
      });
    }

    for (const seq of ctx.diff.sequences) {
      if (seq.changeKind !== "modified" && seq.changeKind !== "removed") continue;
      flags.push({
        targetType: "sequence",
        targetId: null,
        targetKey: seq.key,
        changeSummary:
          seq.changeKind === "removed"
            ? `Séquence retirée entre v${ctx.fromVersionNumber} et v${ctx.toVersionNumber} : ${seq.label}`
            : `Séquence modifiée entre v${ctx.fromVersionNumber} et v${ctx.toVersionNumber} : ${seq.label}`,
        diffDetails: {
          changeKind: seq.changeKind,
          label: seq.label,
          parentKey: seq.parentKey,
          changedFields: seq.changedFields,
        },
      });
    }

    for (const seance of ctx.diff.seances) {
      if (seance.changeKind !== "modified" && seance.changeKind !== "removed") continue;
      flags.push({
        targetType: "seance",
        targetId: null,
        targetKey: seance.key,
        changeSummary:
          seance.changeKind === "removed"
            ? `Séance retirée entre v${ctx.fromVersionNumber} et v${ctx.toVersionNumber} : ${seance.label}`
            : `Séance modifiée entre v${ctx.fromVersionNumber} et v${ctx.toVersionNumber} : ${seance.label}`,
        diffDetails: {
          changeKind: seance.changeKind,
          label: seance.label,
          parentKey: seance.parentKey,
          changedFields: seance.changedFields,
        },
      });
    }

    return flags;
  },
};

/**
 * Real Ticket 05 marker: flags every active current approved amendment on the subject
 * that is pinned to an earlier official version and lacks an active compatibility
 * confirmation for the newly approved version (spec4 §3.5 / D-13).
 */
export const amendmentCompatibilityMarker: DownstreamReReviewMarker = {
  name: "amendment_compatibility",
  async collectFlags(tx, ctx): Promise<ReReviewFlagDraft[]> {
    const activeApprovedAmendments = await tx
      .select()
      .from(instructorAmendments)
      .where(
        and(
          eq(instructorAmendments.subjectId, ctx.subjectId),
          eq(instructorAmendments.lifecycleStatus, "approved"),
          isNull(instructorAmendments.supersededById),
        ),
      );

    if (activeApprovedAmendments.length === 0) return [];

    const activeConfirmations = await tx
      .select({ amendmentId: amendmentVersionCompatibilities.amendmentId })
      .from(amendmentVersionCompatibilities)
      .where(
        and(
          eq(amendmentVersionCompatibilities.subjectId, ctx.subjectId),
          eq(amendmentVersionCompatibilities.curriculumVersionId, ctx.toVersionId),
          isNull(amendmentVersionCompatibilities.revokedAt),
        ),
      );
    const confirmedIds = new Set(activeConfirmations.map((row) => row.amendmentId));

    const flags: ReReviewFlagDraft[] = [];
    for (const amendment of activeApprovedAmendments) {
      if (amendment.pinnedCurriculumVersionId === ctx.toVersionId) continue;
      if (confirmedIds.has(amendment.id)) continue;

      const directlyImpactedKeys = findDirectlyImpactedStructuralKeys(
        amendment.affectedSessions,
        ctx.diff,
      );

      flags.push({
        targetType: "amendment",
        targetId: amendment.id,
        targetKey: `amendment:${amendment.id}`,
        changeSummary:
          directlyImpactedKeys.length > 0
            ? `Amendement « ${amendment.title} » (v${amendment.versionNumber}) impacté par des changements structurels : confirmation de compatibilité requise pour v${ctx.toVersionNumber}.`
            : `Amendement « ${amendment.title} » (v${amendment.versionNumber}) épinglé à une version antérieure : confirmation de compatibilité requise pour v${ctx.toVersionNumber}.`,
        diffDetails: {
          amendmentGroupId: amendment.amendmentGroupId,
          amendmentVersionNumber: amendment.versionNumber,
          pinnedCurriculumVersionId: amendment.pinnedCurriculumVersionId,
          directlyImpactedStructuralKeys: directlyImpactedKeys,
          trigger: "version_progression",
        },
      });
    }

    return flags;
  },
};

export function createDefaultReReviewMarkers(): readonly DownstreamReReviewMarker[] {
  return [structuralFutureSessionMarker, amendmentCompatibilityMarker];
}
