import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  AMENDMENT_ORIGIN,
  curriculumProposalSchema,
  type AmendmentCompatibilityRecord,
  type AmendmentCompatibilityResponse,
  type AmendmentConfirmCompatibilityRequest,
  type AmendmentCreateRequest,
  type AmendmentListResponse,
  type AmendmentNewVersionRequest,
  type AmendmentRejectRequest,
  type AmendmentRevokeCompatibilityRequest,
  type AmendmentUpdateDraftRequest,
  type CurriculumVersionStatus,
  type InstructorAmendmentDto,
} from "@ipa/contracts";
import type { Db } from "../db/client.js";
import {
  amendmentVersionCompatibilities,
  auditEvents,
  curriculumReReviewFlags,
  curriculumVersions,
  instructorAmendments,
  subjects,
} from "../db/schema.js";
import {
  canConfirmCompatibility,
  canCreateAmendmentOnVersionStatus,
  canCreateNewVersionFromAmendment,
  canEditAmendmentInPlace,
  canSubmitAmendmentForReview,
  canTransitionAmendmentToApproved,
  canTransitionAmendmentToRejected,
  evaluateAmendmentEligibility,
  validateAffectedSessionsAgainstProposal,
} from "../domain/amendment-rules.js";
import { conflictError, forbiddenError, validationError } from "../http/errors.js";
import {
  assertAmendmentAccess,
  assertCompatibilityAccess,
  assertSubjectAccess,
  assertVersionsInSubject,
  type DbExecutor,
} from "./subject-access.js";

type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type AmendmentRow = typeof instructorAmendments.$inferSelect;
type CompatibilityRow = typeof amendmentVersionCompatibilities.$inferSelect;

interface VersionBrief {
  id: string;
  versionNumber: number;
  status: CurriculumVersionStatus;
  supersedesVersionId: string | null;
}

function requireFirst<T>(rows: T[], label: string): T {
  const row = rows[0];
  if (!row) throw new Error(`${label} : aucune ligne retournée.`);
  return row;
}

function toVersionStatus(status: string): CurriculumVersionStatus {
  if (status === "draft" || status === "approved" || status === "superseded") {
    return status;
  }
  throw new Error(`Statut de version de curriculum inattendu : ${status}`);
}

async function lockSubjectForUpdate(
  tx: Transaction,
  subjectId: string,
  actorId: string,
): Promise<void> {
  const rows = await tx
    .select({ id: subjects.id, createdBy: subjects.createdBy })
    .from(subjects)
    .where(eq(subjects.id, subjectId))
    .for("update");
  const subject = rows[0];
  if (!subject || subject.createdBy !== actorId) {
    throw forbiddenError();
  }
}

async function loadSubjectVersionsMap(
  dbOrTx: DbExecutor,
  subjectId: string,
): Promise<Map<string, VersionBrief>> {
  const rows = await dbOrTx
    .select({
      id: curriculumVersions.id,
      versionNumber: curriculumVersions.versionNumber,
      status: curriculumVersions.status,
      supersedesVersionId: curriculumVersions.supersedesVersionId,
    })
    .from(curriculumVersions)
    .where(eq(curriculumVersions.subjectId, subjectId));

  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        versionNumber: row.versionNumber,
        status: toVersionStatus(row.status),
        supersedesVersionId: row.supersedesVersionId,
      },
    ]),
  );
}

function toCompatibilityDto(
  row: CompatibilityRow,
  versionNumber: number,
): AmendmentCompatibilityRecord {
  return {
    id: row.id,
    amendmentId: row.amendmentId,
    curriculumVersionId: row.curriculumVersionId,
    curriculumVersionNumber: versionNumber,
    confirmedBy: row.confirmedBy,
    confirmedAt: row.confirmedAt.toISOString(),
    note: row.note,
    revokedBy: row.revokedBy,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    revocationReason: row.revocationReason,
    isActive: row.revokedAt === null,
  };
}

function projectAmendmentDto(
  row: AmendmentRow,
  versionsById: ReadonlyMap<string, VersionBrief>,
  compatibilities: readonly CompatibilityRow[],
  targetVersion: VersionBrief | null,
): InstructorAmendmentDto {
  const pinned = versionsById.get(row.pinnedCurriculumVersionId);
  if (!pinned) {
    throw new Error(`Version officielle épinglée introuvable : ${row.pinnedCurriculumVersionId}`);
  }

  const confirmedVersions = compatibilities
    .map((compat) => {
      const target = versionsById.get(compat.curriculumVersionId);
      return toCompatibilityDto(compat, target?.versionNumber ?? 1);
    })
    .sort((a, b) => b.confirmedAt.localeCompare(a.confirmedAt));

  const hasActiveCompatibilityForTarget = Boolean(
    targetVersion &&
    compatibilities.some(
      (compat) => compat.curriculumVersionId === targetVersion.id && compat.revokedAt === null,
    ),
  );

  const evalResult = evaluateAmendmentEligibility(
    {
      lifecycleStatus: row.lifecycleStatus,
      supersededById: row.supersededById,
      pinnedCurriculumVersionId: row.pinnedCurriculumVersionId,
      targetCurriculumVersionId: targetVersion?.id ?? null,
      targetCurriculumVersionStatus: targetVersion?.status ?? null,
      targetCurriculumVersionNumber: targetVersion?.versionNumber ?? null,
      pinnedCurriculumVersionNumber: pinned.versionNumber,
      hasActiveCompatibilityForTarget,
    },
    pinned.status,
  );

  return {
    id: row.id,
    subjectId: row.subjectId,
    amendmentGroupId: row.amendmentGroupId,
    versionNumber: row.versionNumber,
    pinnedCurriculumVersionId: row.pinnedCurriculumVersionId,
    pinnedCurriculumVersionNumber: pinned.versionNumber,
    pinnedCurriculumVersionStatus: pinned.status,
    origin: AMENDMENT_ORIGIN,
    kind: row.kind,
    visibility: row.visibility,
    title: row.title,
    content: row.content,
    reason: row.reason,
    affectedSessions: row.affectedSessions,
    lifecycleStatus: row.lifecycleStatus,
    authorId: row.authorId,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    reviewNote: row.reviewNote,
    supersededById: row.supersededById,
    isCurrentApproved: evalResult.isCurrentApproved,
    canApprove: evalResult.canApprove,
    eligibility: evalResult.eligibility,
    enrichmentCompatibilityConfirmed: evalResult.enrichmentCompatibilityConfirmed,
    confirmedVersions,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function hydrateAmendmentDto(
  dbOrTx: DbExecutor,
  row: AmendmentRow,
  preferredTargetVersionId?: string | null,
): Promise<InstructorAmendmentDto> {
  const versionsById = await loadSubjectVersionsMap(dbOrTx, row.subjectId);
  const compatRows = await dbOrTx
    .select()
    .from(amendmentVersionCompatibilities)
    .where(eq(amendmentVersionCompatibilities.amendmentId, row.id))
    .orderBy(desc(amendmentVersionCompatibilities.confirmedAt));

  let targetVersion: VersionBrief | null = null;
  if (preferredTargetVersionId) {
    targetVersion = versionsById.get(preferredTargetVersionId) ?? null;
  } else {
    for (const version of versionsById.values()) {
      if (version.status === "approved") {
        targetVersion = version;
        break;
      }
    }
  }

  return projectAmendmentDto(row, versionsById, compatRows, targetVersion);
}

/** Lists all Formateur amendments for a subject with eligibility projected for the target version. */
export async function listSubjectAmendments(
  db: Db,
  actorId: string,
  input: { subjectId: string; curriculumVersionId?: string },
): Promise<AmendmentListResponse> {
  if (input.curriculumVersionId) {
    await assertVersionsInSubject(db, actorId, input.subjectId, [input.curriculumVersionId]);
  } else {
    await assertSubjectAccess(db, actorId, input.subjectId);
  }

  const versionsById = await loadSubjectVersionsMap(db, input.subjectId);
  let targetVersion: VersionBrief | null = null;
  if (input.curriculumVersionId) {
    targetVersion = versionsById.get(input.curriculumVersionId) ?? null;
  } else {
    for (const version of versionsById.values()) {
      if (version.status === "approved") {
        targetVersion = version;
        break;
      }
    }
  }

  const rows = await db
    .select()
    .from(instructorAmendments)
    .where(eq(instructorAmendments.subjectId, input.subjectId))
    .orderBy(desc(instructorAmendments.createdAt), desc(instructorAmendments.versionNumber));

  const compatRows =
    rows.length > 0
      ? await db
          .select()
          .from(amendmentVersionCompatibilities)
          .where(
            inArray(
              amendmentVersionCompatibilities.amendmentId,
              rows.map((row) => row.id),
            ),
          )
          .orderBy(desc(amendmentVersionCompatibilities.confirmedAt))
      : [];

  const compatByAmendmentId = new Map<string, CompatibilityRow[]>();
  for (const compat of compatRows) {
    const existing = compatByAmendmentId.get(compat.amendmentId) ?? [];
    existing.push(compat);
    compatByAmendmentId.set(compat.amendmentId, existing);
  }

  return {
    targetCurriculumVersionId: targetVersion?.id ?? null,
    amendments: rows.map((row) =>
      projectAmendmentDto(row, versionsById, compatByAmendmentId.get(row.id) ?? [], targetVersion),
    ),
  };
}

/** Creates a v1 draft Formateur amendment pinned to a draft or approved official version. */
export async function createAmendmentDraft(
  db: Db,
  actorId: string,
  subjectId: string,
  input: AmendmentCreateRequest,
): Promise<InstructorAmendmentDto> {
  await assertVersionsInSubject(db, actorId, subjectId, [input.pinnedCurriculumVersionId]);

  const created = await db.transaction(async (tx) => {
    await lockSubjectForUpdate(tx, subjectId, actorId);

    const pinnedRows = await tx
      .select()
      .from(curriculumVersions)
      .where(
        and(
          eq(curriculumVersions.id, input.pinnedCurriculumVersionId),
          eq(curriculumVersions.subjectId, subjectId),
        ),
      )
      .for("update");
    const pinned = pinnedRows[0];
    if (!pinned) throw forbiddenError();

    const pinnedStatus = toVersionStatus(pinned.status);
    if (!canCreateAmendmentOnVersionStatus(pinnedStatus)) {
      throw conflictError(
        "Un amendement ne peut pas être créé sur une version officielle remplacée.",
      );
    }

    const parsedProposal = curriculumProposalSchema.safeParse(pinned.proposalJson);
    if (!parsedProposal.success) {
      throw conflictError(
        "La version de curriculum épinglée ne contient pas une structure exploitable.",
      );
    }
    const sessionErrors = validateAffectedSessionsAgainstProposal(
      input.affectedSessions,
      parsedProposal.data,
    );
    if (sessionErrors.length > 0) {
      throw validationError(sessionErrors);
    }

    const inserted = requireFirst(
      await tx
        .insert(instructorAmendments)
        .values({
          subjectId,
          versionNumber: 1,
          pinnedCurriculumVersionId: pinned.id,
          origin: AMENDMENT_ORIGIN,
          kind: input.kind,
          visibility: input.visibility,
          title: input.title,
          content: input.content,
          reason: input.reason,
          affectedSessions: input.affectedSessions,
          lifecycleStatus: "draft",
          authorId: actorId,
        })
        .returning(),
      "amendement formateur",
    );

    await tx.insert(auditEvents).values({
      actorId,
      action: "amendment_added",
      targetType: "instructor_amendment",
      targetId: inserted.id,
      metadata: {
        subjectId,
        amendmentGroupId: inserted.amendmentGroupId,
        versionNumber: inserted.versionNumber,
        pinnedCurriculumVersionId: inserted.pinnedCurriculumVersionId,
        origin: AMENDMENT_ORIGIN,
        kind: inserted.kind,
        visibility: inserted.visibility,
      },
    });

    return inserted;
  });

  return hydrateAmendmentDto(db, created);
}

/** Updates editable fields of a draft amendment in place. Never alters pinned version or origin. */
export async function updateAmendmentDraft(
  db: Db,
  actorId: string,
  amendmentId: string,
  input: AmendmentUpdateDraftRequest,
): Promise<InstructorAmendmentDto> {
  const { subjectId } = await assertAmendmentAccess(db, actorId, amendmentId);

  const updated = await db.transaction(async (tx) => {
    await lockSubjectForUpdate(tx, subjectId, actorId);

    const rows = await tx
      .select()
      .from(instructorAmendments)
      .where(eq(instructorAmendments.id, amendmentId))
      .for("update");
    const amendment = rows[0];
    if (!amendment) throw forbiddenError();

    if (!canEditAmendmentInPlace(amendment.lifecycleStatus)) {
      throw conflictError(
        "Cet amendement est figé dès son passage en révision. Créez une nouvelle version (vN+1) pour le faire évoluer.",
      );
    }

    if (input.affectedSessions) {
      const pinnedRows = await tx
        .select({ proposalJson: curriculumVersions.proposalJson })
        .from(curriculumVersions)
        .where(eq(curriculumVersions.id, amendment.pinnedCurriculumVersionId));
      const pinned = pinnedRows[0];
      const parsed = pinned ? curriculumProposalSchema.safeParse(pinned.proposalJson) : null;
      if (!parsed || !parsed.success) {
        throw conflictError(
          "La version de curriculum épinglée ne contient pas une structure exploitable.",
        );
      }
      const sessionErrors = validateAffectedSessionsAgainstProposal(
        input.affectedSessions,
        parsed.data,
      );
      if (sessionErrors.length > 0) {
        throw validationError(sessionErrors);
      }
    }

    return requireFirst(
      await tx
        .update(instructorAmendments)
        .set({
          ...(input.kind !== undefined ? { kind: input.kind } : {}),
          ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.content !== undefined ? { content: input.content } : {}),
          ...(input.reason !== undefined ? { reason: input.reason } : {}),
          ...(input.affectedSessions !== undefined
            ? { affectedSessions: input.affectedSessions }
            : {}),
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(instructorAmendments.id, amendment.id),
            eq(instructorAmendments.lifecycleStatus, "draft"),
          ),
        )
        .returning(),
      "mise à jour du brouillon d'amendement",
    );
  });

  return hydrateAmendmentDto(db, updated);
}

/** Creates a new vN+1 draft in the same amendment group from an approved or rejected version. */
export async function createNewAmendmentVersion(
  db: Db,
  actorId: string,
  sourceAmendmentId: string,
  input: AmendmentNewVersionRequest,
): Promise<InstructorAmendmentDto> {
  const { subjectId, amendmentGroupId } = await assertAmendmentAccess(
    db,
    actorId,
    sourceAmendmentId,
  );
  await assertVersionsInSubject(db, actorId, subjectId, [input.pinnedCurriculumVersionId]);

  const created = await db.transaction(async (tx) => {
    await lockSubjectForUpdate(tx, subjectId, actorId);

    const groupRows = await tx
      .select()
      .from(instructorAmendments)
      .where(eq(instructorAmendments.amendmentGroupId, amendmentGroupId))
      .for("update");
    const source = groupRows.find((row) => row.id === sourceAmendmentId);
    if (!source) throw forbiddenError();

    if (!canCreateNewVersionFromAmendment(source.lifecycleStatus)) {
      throw conflictError(
        "Une nouvelle version ne peut être créée qu'à partir d'un amendement approuvé ou rejeté.",
      );
    }

    const hasOpenVersion = groupRows.some(
      (row) => row.lifecycleStatus === "draft" || row.lifecycleStatus === "in_review",
    );
    if (hasOpenVersion) {
      throw conflictError(
        "Un brouillon ou une révision en cours existe déjà pour ce groupe d'amendement.",
      );
    }

    const pinnedRows = await tx
      .select()
      .from(curriculumVersions)
      .where(
        and(
          eq(curriculumVersions.id, input.pinnedCurriculumVersionId),
          eq(curriculumVersions.subjectId, subjectId),
        ),
      )
      .for("update");
    const pinned = pinnedRows[0];
    if (!pinned) throw forbiddenError();

    const pinnedStatus = toVersionStatus(pinned.status);
    if (!canCreateAmendmentOnVersionStatus(pinnedStatus)) {
      throw conflictError(
        "La nouvelle révision d'amendement ne peut pas être épinglée à une version officielle remplacée.",
      );
    }

    const nextAffectedSessions = input.affectedSessions ?? source.affectedSessions;
    const parsedProposal = curriculumProposalSchema.safeParse(pinned.proposalJson);
    if (!parsedProposal.success) {
      throw conflictError(
        "La version de curriculum épinglée ne contient pas une structure exploitable.",
      );
    }
    const sessionErrors = validateAffectedSessionsAgainstProposal(
      nextAffectedSessions,
      parsedProposal.data,
    );
    if (sessionErrors.length > 0) {
      throw validationError(sessionErrors);
    }

    const nextVersionNumber =
      groupRows.reduce((max, row) => Math.max(max, row.versionNumber), 0) + 1;

    const inserted = requireFirst(
      await tx
        .insert(instructorAmendments)
        .values({
          subjectId,
          amendmentGroupId,
          versionNumber: nextVersionNumber,
          pinnedCurriculumVersionId: pinned.id,
          origin: AMENDMENT_ORIGIN,
          kind: input.kind ?? source.kind,
          visibility: input.visibility ?? source.visibility,
          title: input.title ?? source.title,
          content: input.content ?? source.content,
          reason: input.reason ?? source.reason,
          affectedSessions: nextAffectedSessions,
          lifecycleStatus: "draft",
          authorId: actorId,
        })
        .returning(),
      "nouvelle version d'amendement",
    );

    await tx.insert(auditEvents).values({
      actorId,
      action: "amendment_added",
      targetType: "instructor_amendment",
      targetId: inserted.id,
      metadata: {
        subjectId,
        amendmentGroupId,
        versionNumber: inserted.versionNumber,
        previousVersionId: source.id,
        pinnedCurriculumVersionId: inserted.pinnedCurriculumVersionId,
        origin: AMENDMENT_ORIGIN,
      },
    });

    return inserted;
  });

  return hydrateAmendmentDto(db, created);
}

/** Transitions draft -> in_review (freezes content permanently). Permitted on draft official versions (Option 2A). */
export async function submitAmendmentForReview(
  db: Db,
  actorId: string,
  amendmentId: string,
): Promise<InstructorAmendmentDto> {
  const { subjectId } = await assertAmendmentAccess(db, actorId, amendmentId);

  const updated = await db.transaction(async (tx) => {
    await lockSubjectForUpdate(tx, subjectId, actorId);

    const rows = await tx
      .select()
      .from(instructorAmendments)
      .where(eq(instructorAmendments.id, amendmentId))
      .for("update");
    const amendment = rows[0];
    if (!amendment) throw forbiddenError();

    if (!canSubmitAmendmentForReview(amendment.lifecycleStatus)) {
      throw conflictError("Seul un amendement en brouillon peut être soumis pour révision.");
    }

    return requireFirst(
      await tx
        .update(instructorAmendments)
        .set({
          lifecycleStatus: "in_review",
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(instructorAmendments.id, amendment.id),
            eq(instructorAmendments.lifecycleStatus, "draft"),
          ),
        )
        .returning(),
      "soumission d'amendement",
    );
  });

  return hydrateAmendmentDto(db, updated);
}

/**
 * Transitions in_review -> approved ONLY when the pinned official curriculum version is currently approved.
 * Atomically supersedes any prior current approved version in the same amendment group,
 * emits enrichment_approved, and resolves only that prior amendment's matching re-review flag for the pinned version.
 */
export async function approveAmendment(
  db: Db,
  actorId: string,
  amendmentId: string,
  input: { reviewNote?: string },
): Promise<InstructorAmendmentDto> {
  const { subjectId, amendmentGroupId } = await assertAmendmentAccess(db, actorId, amendmentId);

  const approved = await db.transaction(async (tx) => {
    await lockSubjectForUpdate(tx, subjectId, actorId);

    const groupRows = await tx
      .select()
      .from(instructorAmendments)
      .where(eq(instructorAmendments.amendmentGroupId, amendmentGroupId))
      .for("update");
    const amendment = groupRows.find((row) => row.id === amendmentId);
    if (!amendment) throw forbiddenError();

    const pinnedRows = await tx
      .select()
      .from(curriculumVersions)
      .where(eq(curriculumVersions.id, amendment.pinnedCurriculumVersionId))
      .for("update");
    const pinned = pinnedRows[0];
    if (!pinned) throw forbiddenError();

    const pinnedStatus = toVersionStatus(pinned.status);
    const eligibilityCheck = canTransitionAmendmentToApproved(
      amendment.lifecycleStatus,
      pinnedStatus,
    );
    if (!eligibilityCheck.ok) {
      throw conflictError(eligibilityCheck.message);
    }

    // Re-validate affected_sessions against the now-approved official snapshot.
    const parsedProposal = curriculumProposalSchema.safeParse(pinned.proposalJson);
    if (!parsedProposal.success) {
      throw conflictError(
        "La version de curriculum épinglée ne contient pas une structure exploitable.",
      );
    }
    const sessionErrors = validateAffectedSessionsAgainstProposal(
      amendment.affectedSessions,
      parsedProposal.data,
    );
    if (sessionErrors.length > 0) {
      throw conflictError(
        `Les séances ou modules ciblés ne correspondent plus à la version officielle approuvée : ${sessionErrors.map((e) => e.message).join(" ")}`,
      );
    }

    // Step 1: Link any prior current approved version in the same group BEFORE approving this one
    // (preserves the partial unique index and verified by the deferred commit trigger).
    const priorCurrentApproved = groupRows.find(
      (row) =>
        row.id !== amendment.id &&
        row.lifecycleStatus === "approved" &&
        row.supersededById === null,
    );
    if (priorCurrentApproved) {
      await tx
        .update(instructorAmendments)
        .set({
          supersededById: amendment.id,
          updatedAt: sql`now()`,
        })
        .where(eq(instructorAmendments.id, priorCurrentApproved.id));
    }

    // Step 2: Transition this version to approved.
    const updated = requireFirst(
      await tx
        .update(instructorAmendments)
        .set({
          lifecycleStatus: "approved",
          reviewedBy: actorId,
          reviewedAt: sql`now()`,
          reviewNote: input.reviewNote ?? null,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(instructorAmendments.id, amendment.id),
            eq(instructorAmendments.lifecycleStatus, "in_review"),
          ),
        )
        .returning(),
      "approbation d'amendement",
    );

    await tx.insert(auditEvents).values({
      actorId,
      action: "enrichment_approved",
      targetType: "instructor_amendment",
      targetId: updated.id,
      metadata: {
        subjectId,
        amendmentGroupId,
        versionNumber: updated.versionNumber,
        pinnedCurriculumVersionId: updated.pinnedCurriculumVersionId,
        origin: AMENDMENT_ORIGIN,
        ...(priorCurrentApproved ? { supersedesAmendmentId: priorCurrentApproved.id } : {}),
        ...(input.reviewNote ? { reviewNote: input.reviewNote } : {}),
      },
    });

    // Step 3: If this approved version supersedes an earlier approved amendment in the same group,
    // resolve ONLY open amendment re-review flags for that exact superseded amendment + pinned version.
    if (priorCurrentApproved) {
      const resolvedFlags = await tx
        .update(curriculumReReviewFlags)
        .set({
          status: "resolved",
          resolutionTrigger: "superseded_by_amendment",
          resolutionRefId: updated.id,
          resolvedBy: actorId,
          resolvedAt: sql`now()`,
          resolutionNote:
            input.reviewNote ??
            `Remplacé par la version approuvée v${updated.versionNumber} épinglée à cette révision officielle.`,
        })
        .where(
          and(
            eq(curriculumReReviewFlags.subjectId, subjectId),
            eq(curriculumReReviewFlags.toVersionId, updated.pinnedCurriculumVersionId),
            eq(curriculumReReviewFlags.targetType, "amendment"),
            eq(curriculumReReviewFlags.targetId, priorCurrentApproved.id),
            eq(curriculumReReviewFlags.status, "pending_re_review"),
          ),
        )
        .returning();

      for (const flag of resolvedFlags) {
        await tx.insert(auditEvents).values({
          actorId,
          action: "re_review_flag_resolved",
          targetType: "curriculum_re_review_flag",
          targetId: flag.id,
          metadata: {
            subjectId,
            fromVersionId: flag.fromVersionId,
            toVersionId: flag.toVersionId,
            targetType: flag.targetType,
            targetId: flag.targetId,
            targetKey: flag.targetKey,
            resolutionTrigger: "superseded_by_amendment",
            resolutionRefId: updated.id,
          },
        });
      }
    }

    return updated;
  });

  return hydrateAmendmentDto(db, approved);
}

/** Transitions in_review -> rejected with mandatory reason and enrichment_rejected audit event. */
export async function rejectAmendment(
  db: Db,
  actorId: string,
  amendmentId: string,
  input: AmendmentRejectRequest,
): Promise<InstructorAmendmentDto> {
  const { subjectId } = await assertAmendmentAccess(db, actorId, amendmentId);

  const rejected = await db.transaction(async (tx) => {
    await lockSubjectForUpdate(tx, subjectId, actorId);

    const rows = await tx
      .select()
      .from(instructorAmendments)
      .where(eq(instructorAmendments.id, amendmentId))
      .for("update");
    const amendment = rows[0];
    if (!amendment) throw forbiddenError();

    if (!canTransitionAmendmentToRejected(amendment.lifecycleStatus)) {
      throw conflictError("Seul un amendement soumis en révision peut être rejeté.");
    }

    const updated = requireFirst(
      await tx
        .update(instructorAmendments)
        .set({
          lifecycleStatus: "rejected",
          reviewedBy: actorId,
          reviewedAt: sql`now()`,
          reviewNote: input.reviewNote,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(instructorAmendments.id, amendment.id),
            eq(instructorAmendments.lifecycleStatus, "in_review"),
          ),
        )
        .returning(),
      "rejet d'amendement",
    );

    await tx.insert(auditEvents).values({
      actorId,
      action: "enrichment_rejected",
      targetType: "instructor_amendment",
      targetId: updated.id,
      metadata: {
        subjectId,
        amendmentGroupId: updated.amendmentGroupId,
        versionNumber: updated.versionNumber,
        pinnedCurriculumVersionId: updated.pinnedCurriculumVersionId,
        origin: AMENDMENT_ORIGIN,
        reviewNote: input.reviewNote,
      },
    });

    return updated;
  });

  return hydrateAmendmentDto(db, rejected);
}

/**
 * Records an explicit append-only compatibility confirmation for a strictly later approved
 * official curriculum version. Resolves ONLY the matching amendment re-review flag for that
 * exact amendment and target curriculum version — never structural flags.
 */
export async function confirmAmendmentCompatibility(
  db: Db,
  actorId: string,
  amendmentId: string,
  input: AmendmentConfirmCompatibilityRequest,
): Promise<AmendmentCompatibilityResponse> {
  const { subjectId } = await assertAmendmentAccess(db, actorId, amendmentId);
  await assertVersionsInSubject(db, actorId, subjectId, [input.curriculumVersionId]);

  const result = await db.transaction(async (tx) => {
    await lockSubjectForUpdate(tx, subjectId, actorId);

    const amendmentRows = await tx
      .select()
      .from(instructorAmendments)
      .where(eq(instructorAmendments.id, amendmentId))
      .for("update");
    const amendment = amendmentRows[0];
    if (!amendment) throw forbiddenError();

    const versionRows = await tx
      .select({
        id: curriculumVersions.id,
        versionNumber: curriculumVersions.versionNumber,
        status: curriculumVersions.status,
      })
      .from(curriculumVersions)
      .where(
        inArray(curriculumVersions.id, [
          amendment.pinnedCurriculumVersionId,
          input.curriculumVersionId,
        ]),
      )
      .for("update");
    const pinnedVersion = versionRows.find((v) => v.id === amendment.pinnedCurriculumVersionId);
    const targetVersion = versionRows.find((v) => v.id === input.curriculumVersionId);
    if (!pinnedVersion || !targetVersion) throw forbiddenError();

    const check = canConfirmCompatibility({
      amendmentStatus: amendment.lifecycleStatus,
      supersededById: amendment.supersededById,
      pinnedVersionNumber: pinnedVersion.versionNumber,
      targetVersionStatus: toVersionStatus(targetVersion.status),
      targetVersionNumber: targetVersion.versionNumber,
    });
    if (!check.ok) {
      throw conflictError(check.message);
    }

    const existingActive = await tx
      .select({ id: amendmentVersionCompatibilities.id })
      .from(amendmentVersionCompatibilities)
      .where(
        and(
          eq(amendmentVersionCompatibilities.amendmentId, amendment.id),
          eq(amendmentVersionCompatibilities.curriculumVersionId, targetVersion.id),
          isNull(amendmentVersionCompatibilities.revokedAt),
        ),
      );
    if (existingActive.length > 0) {
      throw conflictError(
        "Une confirmation de compatibilité active existe déjà pour cet amendement et cette version officielle.",
      );
    }

    const compat = requireFirst(
      await tx
        .insert(amendmentVersionCompatibilities)
        .values({
          amendmentId: amendment.id,
          curriculumVersionId: targetVersion.id,
          subjectId,
          confirmedBy: actorId,
          note: input.note ?? null,
        })
        .returning(),
      "confirmation de compatibilité",
    );

    await tx.insert(auditEvents).values({
      actorId,
      action: "enrichment_compatibility_confirmed",
      targetType: "instructor_amendment",
      targetId: amendment.id,
      metadata: {
        subjectId,
        compatibilityId: compat.id,
        amendmentGroupId: amendment.amendmentGroupId,
        pinnedCurriculumVersionId: amendment.pinnedCurriculumVersionId,
        curriculumVersionId: targetVersion.id,
        curriculumVersionNumber: targetVersion.versionNumber,
        ...(input.note ? { note: input.note } : {}),
      },
    });

    // Resolve ONLY the open amendment re-review flag for this exact amendment + target version.
    const resolvedFlags = await tx
      .update(curriculumReReviewFlags)
      .set({
        status: "resolved",
        resolutionTrigger: "compatibility_confirmed",
        resolutionRefId: compat.id,
        resolvedBy: actorId,
        resolvedAt: sql`now()`,
        resolutionNote:
          input.note ??
          `Compatibilité explicitement confirmée pour la version officielle v${targetVersion.versionNumber}.`,
      })
      .where(
        and(
          eq(curriculumReReviewFlags.subjectId, subjectId),
          eq(curriculumReReviewFlags.toVersionId, targetVersion.id),
          eq(curriculumReReviewFlags.targetType, "amendment"),
          eq(curriculumReReviewFlags.targetId, amendment.id),
          eq(curriculumReReviewFlags.status, "pending_re_review"),
        ),
      )
      .returning();

    for (const flag of resolvedFlags) {
      await tx.insert(auditEvents).values({
        actorId,
        action: "re_review_flag_resolved",
        targetType: "curriculum_re_review_flag",
        targetId: flag.id,
        metadata: {
          subjectId,
          fromVersionId: flag.fromVersionId,
          toVersionId: flag.toVersionId,
          targetType: flag.targetType,
          targetId: flag.targetId,
          targetKey: flag.targetKey,
          resolutionTrigger: "compatibility_confirmed",
          resolutionRefId: compat.id,
        },
      });
    }

    return {
      amendment,
      compat,
      targetVersionNumber: targetVersion.versionNumber,
    };
  });

  const hydrated = await hydrateAmendmentDto(
    db,
    result.amendment,
    result.compat.curriculumVersionId,
  );
  return {
    compatibility: toCompatibilityDto(result.compat, result.targetVersionNumber),
    amendment: hydrated,
  };
}

/**
 * One-way revocation of an active compatibility confirmation. Preserves the historical
 * confirmation row permanently, emits enrichment_compatibility_revoked, and (Option 1A)
 * inserts a fresh pending_re_review flag when the target version is still currently approved.
 */
export async function revokeAmendmentCompatibility(
  db: Db,
  actorId: string,
  amendmentId: string,
  compatibilityId: string,
  input: AmendmentRevokeCompatibilityRequest,
): Promise<AmendmentCompatibilityResponse> {
  const access = await assertCompatibilityAccess(db, actorId, compatibilityId);
  if (access.amendmentId !== amendmentId) {
    throw forbiddenError();
  }

  const result = await db.transaction(async (tx) => {
    await lockSubjectForUpdate(tx, access.subjectId, actorId);

    const compatRows = await tx
      .select()
      .from(amendmentVersionCompatibilities)
      .where(eq(amendmentVersionCompatibilities.id, compatibilityId))
      .for("update");
    const compat = compatRows[0];
    if (!compat || compat.amendmentId !== amendmentId) throw forbiddenError();

    if (compat.revokedAt !== null) {
      throw conflictError("Cette confirmation de compatibilité est déjà révoquée et immuable.");
    }

    const revoked = requireFirst(
      await tx
        .update(amendmentVersionCompatibilities)
        .set({
          revokedBy: actorId,
          revokedAt: sql`now()`,
          revocationReason: input.revocationReason,
        })
        .where(
          and(
            eq(amendmentVersionCompatibilities.id, compat.id),
            isNull(amendmentVersionCompatibilities.revokedAt),
          ),
        )
        .returning(),
      "révocation de compatibilité",
    );

    const [amendment] = await tx
      .select()
      .from(instructorAmendments)
      .where(eq(instructorAmendments.id, amendmentId));
    const [targetVersion] = await tx
      .select({
        id: curriculumVersions.id,
        versionNumber: curriculumVersions.versionNumber,
        status: curriculumVersions.status,
        supersedesVersionId: curriculumVersions.supersedesVersionId,
      })
      .from(curriculumVersions)
      .where(eq(curriculumVersions.id, revoked.curriculumVersionId));
    if (!amendment || !targetVersion) throw forbiddenError();

    await tx.insert(auditEvents).values({
      actorId,
      action: "enrichment_compatibility_revoked",
      targetType: "instructor_amendment",
      targetId: amendment.id,
      metadata: {
        subjectId: access.subjectId,
        compatibilityId: revoked.id,
        amendmentGroupId: amendment.amendmentGroupId,
        curriculumVersionId: targetVersion.id,
        curriculumVersionNumber: targetVersion.versionNumber,
        revocationReason: input.revocationReason,
      },
    });

    // Option 1A: if targetVersion is still the currently approved official version and this
    // amendment is still current approved, insert a fresh pending_re_review flag without
    // modifying any prior resolved flag history.
    if (
      targetVersion.status === "approved" &&
      amendment.lifecycleStatus === "approved" &&
      amendment.supersededById === null
    ) {
      const fromVersionId =
        targetVersion.supersedesVersionId && targetVersion.supersedesVersionId !== targetVersion.id
          ? targetVersion.supersedesVersionId
          : amendment.pinnedCurriculumVersionId;

      if (fromVersionId !== targetVersion.id) {
        const existingOpen = await tx
          .select({ id: curriculumReReviewFlags.id })
          .from(curriculumReReviewFlags)
          .where(
            and(
              eq(curriculumReReviewFlags.fromVersionId, fromVersionId),
              eq(curriculumReReviewFlags.toVersionId, targetVersion.id),
              eq(curriculumReReviewFlags.targetType, "amendment"),
              eq(curriculumReReviewFlags.targetKey, `amendment:${amendment.id}`),
              eq(curriculumReReviewFlags.status, "pending_re_review"),
            ),
          );

        if (existingOpen.length === 0) {
          await tx.insert(curriculumReReviewFlags).values({
            subjectId: access.subjectId,
            fromVersionId,
            toVersionId: targetVersion.id,
            scopePolicy: "future_sessions_only",
            targetType: "amendment",
            targetId: amendment.id,
            targetKey: `amendment:${amendment.id}`,
            changeSummary: `Compatibilité révoquée pour v${targetVersion.versionNumber} (${amendment.title}) : ${input.revocationReason}`,
            diffDetails: {
              trigger: "compatibility_revoked",
              revokedCompatibilityId: revoked.id,
              revocationReason: input.revocationReason,
              amendmentGroupId: amendment.amendmentGroupId,
              amendmentVersionNumber: amendment.versionNumber,
            },
            status: "pending_re_review",
          });
        }
      }
    }

    return {
      amendment,
      revoked,
      targetVersionNumber: targetVersion.versionNumber,
    };
  });

  const hydrated = await hydrateAmendmentDto(
    db,
    result.amendment,
    result.revoked.curriculumVersionId,
  );
  return {
    compatibility: toCompatibilityDto(result.revoked, result.targetVersionNumber),
    amendment: hydrated,
  };
}
