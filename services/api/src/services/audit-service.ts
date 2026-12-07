import type { Db } from "../db/client.js";
import { auditEvents } from "../db/schema.js";
import {
  AUDIT_DIFF_METADATA_MAX_BYTES,
  AUDIT_STANDARD_METADATA_MAX_BYTES,
  checkAuditMetadataByteLimit,
} from "../domain/pedagogical-plan-diff.js";
import { AppError } from "../http/errors.js";

type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Canonical audit action allowlist synchronized with `context/01-project-overview.md`,
 * `context/03-code-standards.md` §13, and ADR-09 Decision 1 §1.3 & §1.8.
 */
export const AUDIT_EVENT_ACTIONS = [
  "account_created",
  "role_assigned",
  "subject_created",
  "subject_updated",
  "subject_deleted",
  "source_document_uploaded",
  "source_document_replaced",
  "curriculum_draft_created",
  "curriculum_correction_recorded",
  "curriculum_issue_resolved",
  "curriculum_approved",
  "curriculum_approval_rejected",
  "amendment_added",
  "enrichment_approved",
  "enrichment_rejected",
  "enrichment_compatibility_confirmed",
  "enrichment_compatibility_revoked",
  "re_review_flag_resolved",
  "session_template_created",
  "session_template_updated",
  "plan_version_created",
  "plan_draft_edited",
  "plan_submitted_for_review",
  "plan_revalidated",
  "plan_approved",
  "plan_approval_rejected",
  "plan_rejected",
  "plan_archived",
  "ai_run_lifecycle",
  "ai_kill_switch_updated",
  "data_deleted",
] as const;
export type AuditEventAction = (typeof AUDIT_EVENT_ACTIONS)[number];

export const AUDIT_TARGET_TYPES = [
  "user",
  "subject",
  "source_document",
  "curriculum_version",
  "curriculum_issue",
  "curriculum_re_review_flag",
  "instructor_amendment",
  "amendment",
  "module",
  "sequence",
  "seance",
  "session_template",
  "session_template_version",
  "ai_run",
  "ai_runtime_settings",
] as const;
export type AuditTargetType = (typeof AUDIT_TARGET_TYPES)[number];

const AUDIT_ACTION_SET = new Set<string>(AUDIT_EVENT_ACTIONS);
const AUDIT_TARGET_TYPE_SET = new Set<string>(AUDIT_TARGET_TYPES);

const TICKET_08_STANDARD_CEILING_ACTIONS = new Set<AuditEventAction>([
  "session_template_created",
  "session_template_updated",
  "plan_version_created",
  "plan_submitted_for_review",
  "plan_revalidated",
  "plan_approved",
  "plan_approval_rejected",
  "plan_rejected",
  "plan_archived",
]);

export interface AuditEventInput {
  actorId: string | null;
  action: AuditEventAction;
  targetType: AuditTargetType;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Pure validation of audit event action, targetType, and ADR-09 metadata byte ceilings
 * (256 KiB for `plan_draft_edited`, 16 KiB for other Ticket 08 events — zero silent truncation).
 */
export function assertValidAuditEventInput(event: AuditEventInput): void {
  if (!AUDIT_ACTION_SET.has(event.action)) {
    throw new AppError(
      500,
      "INTERNAL_ERROR",
      "Action d'audit non autorisée.",
      [],
      { logContext: { invalidAuditAction: String(event.action) } },
    );
  }
  if (!AUDIT_TARGET_TYPE_SET.has(event.targetType)) {
    throw new AppError(
      500,
      "INTERNAL_ERROR",
      "Type de cible d'audit non autorisé.",
      [],
      { logContext: { invalidAuditTargetType: String(event.targetType) } },
    );
  }

  const metadata = event.metadata ?? {};
  if (event.action === "plan_draft_edited") {
    const check = checkAuditMetadataByteLimit(metadata, AUDIT_DIFF_METADATA_MAX_BYTES);
    if (!check.ok) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        "Les métadonnées d'audit de la modification dépassent la limite autorisée (256 Kio). La modification a été annulée sans troncature.",
        [
          {
            field: "metadata",
            message: `AUDIT_METADATA_SIZE_EXCEEDED (${check.byteLength} > ${check.maxBytes} octets).`,
          },
        ],
      );
    }
  } else if (TICKET_08_STANDARD_CEILING_ACTIONS.has(event.action)) {
    const check = checkAuditMetadataByteLimit(metadata, AUDIT_STANDARD_METADATA_MAX_BYTES);
    if (!check.ok) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        "Les métadonnées d'audit dépassent la limite autorisée (16 Kio).",
        [
          {
            field: "metadata",
            message: `AUDIT_METADATA_SIZE_EXCEEDED (${check.byteLength} > ${check.maxBytes} octets).`,
          },
        ],
      );
    }
  }
}

/** All state-modifying actions append here (code-standards §13). Append-only at the DB level. */
export async function logAuditEvent(db: DbOrTx, event: AuditEventInput): Promise<void> {
  assertValidAuditEventInput(event);
  await db.insert(auditEvents).values({
    actorId: event.actorId,
    action: event.action,
    targetType: event.targetType,
    targetId: event.targetId ?? null,
    metadata: event.metadata ?? {},
  });
}
