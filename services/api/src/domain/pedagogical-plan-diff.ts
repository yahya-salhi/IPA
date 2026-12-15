import type { PedagogicalPlanContent, SessionDeliveryType } from "@ipa/contracts";
import { canonicalJsonStringify } from "./pedagogical-plan-validation.js";

/**
 * Exact 13 top-level canonical editable fields of PedagogicalPlanContent v1.0,
 * lexicographically sorted (`schema_version` excluded as fixed "1.0") — ADR-09 D1 §1.4.
 */
export const CANONICAL_PLAN_EDITABLE_FIELDS = [
  "activities",
  "assessment_approach",
  "competency_codes",
  "delivery_type",
  "description",
  "learner_level",
  "learning_objectives",
  "pedagogical_methods",
  "planned_minutes",
  "prerequisites",
  "resources",
  "safety_instructions",
  "title",
] as const;
export type CanonicalPlanEditableField = (typeof CANONICAL_PLAN_EDITABLE_FIELDS)[number];

const FIELD_TO_CONTENT_KEY: Record<CanonicalPlanEditableField, keyof PedagogicalPlanContent> = {
  activities: "activities",
  assessment_approach: "assessmentApproach",
  competency_codes: "competencyCodes",
  delivery_type: "deliveryType",
  description: "description",
  learner_level: "learnerLevel",
  learning_objectives: "learningObjectives",
  pedagogical_methods: "pedagogicalMethods",
  planned_minutes: "plannedMinutes",
  prerequisites: "prerequisites",
  resources: "resources",
  safety_instructions: "safetyInstructions",
  title: "title",
};

export interface CanonicalFieldChange<TField extends string = string> {
  field: TField;
  before: unknown;
  after: unknown;
}

export interface CanonicalDiffResult<TField extends string = string> {
  changedFields: TField[];
  changes: CanonicalFieldChange<TField>[];
}

/** Recursively clones JSON values with deterministically sorted object keys (preserving array order). */
function toCanonicalJsonValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => toCanonicalJsonValue(item));
  }
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    const val = record[key];
    if (val !== undefined) {
      sorted[key] = toCanonicalJsonValue(val);
    }
  }
  return sorted;
}

/**
 * Pure reconstructable top-level canonical diff for `plan_draft_edited` (ADR-02 §2.5, ADR-09 D1 §1.4).
 *
 * - Compares locked persisted `before` against validated canonical `after` (never trusts client claims).
 * - Emits only fields whose canonical value actually changed, in deterministic lexicographical order.
 * - Guarantees strict 1-to-1 bijection: `changedFields === changes.map(c => c.field)`.
 * - Returns `{ changedFields: [], changes: [] }` for no-op edits.
 */
export function computeCanonicalPlanDiff(
  before: PedagogicalPlanContent,
  after: PedagogicalPlanContent,
): CanonicalDiffResult<CanonicalPlanEditableField> {
  const changes: CanonicalFieldChange<CanonicalPlanEditableField>[] = [];

  for (const field of CANONICAL_PLAN_EDITABLE_FIELDS) {
    const prop = FIELD_TO_CONTENT_KEY[field];
    const beforeVal = before[prop];
    const afterVal = after[prop];

    if (canonicalJsonStringify(beforeVal) !== canonicalJsonStringify(afterVal)) {
      changes.push({
        field,
        before: toCanonicalJsonValue(beforeVal),
        after: toCanonicalJsonValue(afterVal),
      });
    }
  }

  return {
    changedFields: changes.map((c) => c.field),
    changes,
  };
}

/**
 * Editable metadata allowlist for `session_template_updated` (ADR-07 §4.3, ADR-09 D1 §1.3–§1.4).
 * Strictly excludes frozen pinning & identity columns (`id`, `subjectId`, `curriculumVersionId`,
 * `sequenceId`, `sourceSeanceId`, `createdBy`, `createdAt`, `updatedAt`).
 */
export const SESSION_TEMPLATE_EDITABLE_FIELDS = [
  "code",
  "deliveryType",
  "description",
  "plannedMinutes",
  "title",
] as const;
export type SessionTemplateEditableField = (typeof SESSION_TEMPLATE_EDITABLE_FIELDS)[number];

export interface SessionTemplateEditableMetadata {
  code: string;
  title: string;
  description: string | null;
  plannedMinutes: number;
  deliveryType: SessionDeliveryType;
}

export function computeSessionTemplateMetadataDiff(
  before: SessionTemplateEditableMetadata,
  after: SessionTemplateEditableMetadata,
): CanonicalDiffResult<SessionTemplateEditableField> {
  const changes: CanonicalFieldChange<SessionTemplateEditableField>[] = [];

  for (const field of SESSION_TEMPLATE_EDITABLE_FIELDS) {
    const beforeVal = before[field];
    const afterVal = after[field];
    if (canonicalJsonStringify(beforeVal) !== canonicalJsonStringify(afterVal)) {
      changes.push({
        field,
        before: beforeVal,
        after: afterVal,
      });
    }
  }

  return {
    changedFields: changes.map((c) => c.field),
    changes,
  };
}

/** ADR-09 D1 §1.4: 256 KiB ceiling for `plan_draft_edited` metadata (zero silent truncation). */
export const AUDIT_DIFF_METADATA_MAX_BYTES = 262_144;
/** ADR-09 D1 §1.4: 16 KiB ceiling for non-diff Ticket 08 audit event metadata. */
export const AUDIT_STANDARD_METADATA_MAX_BYTES = 16_384;

export function measureJsonUtf8Bytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

export function checkAuditMetadataByteLimit(
  metadata: Record<string, unknown>,
  maxBytes: number,
): { ok: true; byteLength: number } | { ok: false; byteLength: number; maxBytes: number } {
  const byteLength = measureJsonUtf8Bytes(metadata);
  if (byteLength > maxBytes) {
    return { ok: false, byteLength, maxBytes };
  }
  return { ok: true, byteLength };
}
