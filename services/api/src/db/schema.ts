import { sql } from "drizzle-orm";
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  AffectedSessionRef,
  AmendmentKind,
  AmendmentLifecycleStatus,
  AmendmentOrigin,
  AmendmentVisibility,
  ExtractedConflictValue,
  IssueResolution,
  IssueSeverity,
  ProvenanceReference,
  ReReviewFlagStatus,
  ReReviewResolutionTrigger,
  ReReviewTargetType,
  SourceCategory,
  SourceExtractionStatus,
} from "@ipa/contracts";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const roles = pgTable("roles", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  label: text("label").notNull(),
});

export const userRoles = pgTable(
  "user_roles",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.roleId] })],
);

export const subjects = pgTable("subjects", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  moduleNumber: text("module_number"),
  description: text("description"),
  targetAudience: text("target_audience").notNull(),
  plannedHours: integer("planned_hours").notNull(),
  status: text("status").notNull().default("active"),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    metadata: jsonb("metadata")
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (table) => [index("audit_events_occurred_at_idx").on(table.occurredAt)],
);

export const sourceDocuments = pgTable(
  "source_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subjectId: uuid("subject_id")
      .notNull()
      .references(() => subjects.id, { onDelete: "cascade" }),
    category: text("category").$type<SourceCategory>().notNull(),
    title: text("title").notNull(),
    originalFilename: text("original_filename").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    visibility: text("visibility").notNull().default("formateur"),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id),
    currentVersionId: uuid("current_version_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("source_documents_subject_idx").on(table.subjectId)],
);

export const sourceDocumentVersions = pgTable(
  "source_document_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => sourceDocuments.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    storageKey: text("storage_key").notNull(),
    originalFilename: text("original_filename"),
    mimeType: text("mime_type"),
    sizeBytes: integer("size_bytes"),
    sha256: text("sha256"),
    uploadedBy: uuid("uploaded_by").references(() => users.id),
    parserVersion: text("parser_version"),
    extractionStatus: text("extraction_status")
      .$type<SourceExtractionStatus>()
      .notNull()
      .default("pending"),
    extractedAt: timestamp("extracted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("source_document_versions_document_idx").on(table.documentId)],
);

export const curriculumVersions = pgTable(
  "curriculum_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subjectId: uuid("subject_id")
      .notNull()
      .references(() => subjects.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    status: text("status").notNull().default("draft"),
    sourceSetHash: text("source_set_hash").notNull().default(""),
    revisionId: uuid("revision_id").notNull().defaultRandom(),
    validatedRevisionId: uuid("validated_revision_id"),
    staleRevision: boolean("stale_revision").notNull().default(false),
    supersedesVersionId: uuid("supersedes_version_id"),
    proposalJson: jsonb("proposal_json").$type<unknown>().notNull().default({}),
    approvedBy: uuid("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("curriculum_versions_subject_idx").on(table.subjectId)],
);

export const curriculumVersionSources = pgTable(
  "curriculum_version_sources",
  {
    curriculumVersionId: uuid("curriculum_version_id")
      .notNull()
      .references(() => curriculumVersions.id, { onDelete: "cascade" }),
    sourceDocumentVersionId: uuid("source_document_version_id")
      .notNull()
      .references(() => sourceDocumentVersions.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.curriculumVersionId, table.sourceDocumentVersionId] }),
    index("curriculum_version_sources_doc_version_idx").on(table.sourceDocumentVersionId),
  ],
);

export const modules = pgTable(
  "modules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    curriculumVersionId: uuid("curriculum_version_id")
      .notNull()
      .references(() => curriculumVersions.id, { onDelete: "cascade" }),
    moduleNumber: text("module_number"),
    normalizedModuleNumber: text("normalized_module_number"),
    code: text("code").notNull(),
    title: text("title").notNull(),
    plannedHours: doublePrecision("planned_hours"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("modules_version_idx").on(table.curriculumVersionId),
    index("modules_version_norm_number_idx").on(
      table.curriculumVersionId,
      table.normalizedModuleNumber,
    ),
  ],
);

export const sequences = pgTable(
  "sequences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    moduleId: uuid("module_id")
      .notNull()
      .references(() => modules.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    title: text("title").notNull(),
    plannedHours: doublePrecision("planned_hours"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("sequences_module_idx").on(table.moduleId)],
);

export const seances = pgTable(
  "seances",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sequenceId: uuid("sequence_id")
      .notNull()
      .references(() => sequences.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    plannedMinutes: integer("planned_minutes").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("seances_sequence_idx").on(table.sequenceId)],
);

export const competencies = pgTable(
  "competencies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    curriculumVersionId: uuid("curriculum_version_id")
      .notNull()
      .references(() => curriculumVersions.id, { onDelete: "cascade" }),
    subjectId: uuid("subject_id")
      .notNull()
      .references(() => subjects.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    description: text("description").notNull(),
    origin: text("origin").notNull().default("official"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("competencies_version_idx").on(table.curriculumVersionId)],
);

export const evaluationCriteria = pgTable(
  "evaluation_criteria",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    curriculumVersionId: uuid("curriculum_version_id")
      .notNull()
      .references(() => curriculumVersions.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    description: text("description").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("evaluation_criteria_version_idx").on(table.curriculumVersionId)],
);

export const curriculumSourceLinks = pgTable(
  "curriculum_source_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    curriculumVersionId: uuid("curriculum_version_id")
      .notNull()
      .references(() => curriculumVersions.id, { onDelete: "cascade" }),
    fieldPath: text("field_path").notNull(),
    documentVersionId: uuid("document_version_id")
      .notNull()
      .references(() => sourceDocumentVersions.id),
    location: text("location").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("curriculum_source_links_field_idx").on(table.curriculumVersionId, table.fieldPath),
  ],
);

export const curriculumIssues = pgTable(
  "curriculum_issues",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    curriculumVersionId: uuid("curriculum_version_id")
      .notNull()
      .references(() => curriculumVersions.id, { onDelete: "cascade" }),
    revisionId: uuid("revision_id").notNull(),
    code: text("code").notNull(),
    severity: text("severity").$type<IssueSeverity>().notNull(),
    fieldPath: text("field_path").notNull(),
    message: text("message").notNull(),
    references: jsonb("source_references")
      .$type<ProvenanceReference[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    competingReferences: jsonb("competing_references")
      .$type<ProvenanceReference[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    conflictValues: jsonb("conflict_values")
      .$type<ExtractedConflictValue[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    resolution: jsonb("resolution").$type<IssueResolution>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
  },
  (table) => [
    index("curriculum_issues_version_idx").on(table.curriculumVersionId),
    index("curriculum_issues_revision_idx").on(table.curriculumVersionId, table.revisionId),
  ],
);

export const curriculumCorrections = pgTable(
  "curriculum_corrections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    curriculumVersionId: uuid("curriculum_version_id")
      .notNull()
      .references(() => curriculumVersions.id, { onDelete: "cascade" }),
    fieldPath: text("field_path").notNull(),
    value: jsonb("value").$type<string | number>().notNull(),
    decidedBy: uuid("decided_by")
      .notNull()
      .references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("curriculum_corrections_version_idx").on(table.curriculumVersionId, table.fieldPath),
  ],
);

export const instructorAmendments = pgTable(
  "instructor_amendments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subjectId: uuid("subject_id")
      .notNull()
      .references(() => subjects.id, { onDelete: "cascade" }),
    amendmentGroupId: uuid("amendment_group_id").notNull().defaultRandom(),
    versionNumber: integer("version_number").notNull(),
    pinnedCurriculumVersionId: uuid("pinned_curriculum_version_id")
      .notNull()
      .references(() => curriculumVersions.id),
    origin: text("origin").$type<AmendmentOrigin>().notNull().default("instructor_defined"),
    kind: text("kind").$type<AmendmentKind>().notNull(),
    visibility: text("visibility").$type<AmendmentVisibility>().notNull().default("formateur"),
    title: text("title").notNull(),
    content: text("content").notNull(),
    reason: text("reason").notNull(),
    affectedSessions: jsonb("affected_sessions").$type<AffectedSessionRef[]>().notNull(),
    lifecycleStatus: text("lifecycle_status")
      .$type<AmendmentLifecycleStatus>()
      .notNull()
      .default("draft"),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id),
    reviewedBy: uuid("reviewed_by").references(() => users.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
    supersededById: uuid("superseded_by_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("instructor_amendments_subject_idx").on(
      table.subjectId,
      table.amendmentGroupId,
      table.versionNumber,
    ),
    index("instructor_amendments_pinned_version_idx").on(table.pinnedCurriculumVersionId),
  ],
);

export const amendmentVersionCompatibilities = pgTable(
  "amendment_version_compatibilities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    amendmentId: uuid("amendment_id")
      .notNull()
      .references(() => instructorAmendments.id),
    curriculumVersionId: uuid("curriculum_version_id")
      .notNull()
      .references(() => curriculumVersions.id),
    subjectId: uuid("subject_id")
      .notNull()
      .references(() => subjects.id, { onDelete: "cascade" }),
    confirmedBy: uuid("confirmed_by")
      .notNull()
      .references(() => users.id),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull().defaultNow(),
    note: text("note"),
    revokedBy: uuid("revoked_by").references(() => users.id),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revocationReason: text("revocation_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("amendment_compat_lookup_idx").on(
      table.subjectId,
      table.curriculumVersionId,
      table.amendmentId,
    ),
  ],
);

export const curriculumReReviewFlags = pgTable(
  "curriculum_re_review_flags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subjectId: uuid("subject_id")
      .notNull()
      .references(() => subjects.id, { onDelete: "cascade" }),
    fromVersionId: uuid("from_version_id")
      .notNull()
      .references(() => curriculumVersions.id),
    toVersionId: uuid("to_version_id")
      .notNull()
      .references(() => curriculumVersions.id),
    scopePolicy: text("scope_policy")
      .$type<"future_sessions_only">()
      .notNull()
      .default("future_sessions_only"),
    targetType: text("target_type").$type<ReReviewTargetType>().notNull(),
    targetId: uuid("target_id").references(() => instructorAmendments.id),
    targetKey: text("target_key").notNull(),
    changeSummary: text("change_summary").notNull(),
    diffDetails: jsonb("diff_details")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    status: text("status").$type<ReReviewFlagStatus>().notNull().default("pending_re_review"),
    resolutionTrigger: text("resolution_trigger").$type<ReReviewResolutionTrigger>(),
    resolutionRefId: uuid("resolution_ref_id"),
    resolvedBy: uuid("resolved_by").references(() => users.id),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolutionNote: text("resolution_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("curriculum_re_review_flags_subject_idx").on(
      table.subjectId,
      table.toVersionId,
      table.status,
    ),
  ],
);
