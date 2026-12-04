import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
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
  AcknowledgedWarningsEnvelope,
  AffectedSessionRef,
  AiRunStatus,
  AiRunWarning,
  AiRunWorkflow,
  AmendmentKind,
  AmendmentLifecycleStatus,
  AmendmentOrigin,
  AmendmentVisibility,
  ChunkElementKind,
  ChunkOrigin,
  ChunkSourceKind,
  ContentVisibility,
  ExtractedConflictValue,
  IssueResolution,
  IssueSeverity,
  PedagogicalPlanContent,
  PedagogicalPlanValidationReport,
  PlanCreationMode,
  ProvenanceReference,
  ReReviewFlagStatus,
  ReReviewResolutionTrigger,
  ReReviewTargetType,
  RejectedAiCitation,
  SessionDeliveryType,
  SessionTemplateVersionStatus,
  SourceCategory,
  SourceExtractionStatus,
  SourceIndexStatus,
} from "@ipa/contracts";

/** Unconstrained pgvector column type; dimensionality is enforced per-row via vector_dims(embedding) = embedding_dimensions. */
export const pgVector = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return "vector";
  },
  toDriver(value: number[]): string {
    return `[${value.join(",")}]`;
  },
  fromDriver(value: string): number[] {
    const trimmed = value.trim();
    if (trimmed.length <= 2) return [];
    return trimmed
      .slice(1, -1)
      .split(",")
      .map((entry) => Number(entry));
  },
});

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
    pageCount: integer("page_count"),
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
    sessionTemplateId: uuid("session_template_id"),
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

export const aiRuntimeSettings = pgTable("ai_runtime_settings", {
  id: integer("id").primaryKey(),
  aiEnabled: boolean("ai_enabled").notNull().default(true),
  updatedBy: uuid("updated_by").references(() => users.id),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const aiRuns = pgTable(
  "ai_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workflow: text("workflow").$type<AiRunWorkflow>().notNull(),
    subjectId: uuid("subject_id")
      .notNull()
      .references(() => subjects.id, { onDelete: "cascade" }),
    curriculumVersionId: uuid("curriculum_version_id").references(() => curriculumVersions.id),
    sessionTemplateId: uuid("session_template_id"),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id),
    status: text("status").$type<AiRunStatus>().notNull().default("queued"),
    retryEpoch: integer("retry_epoch").notNull().default(1),
    attemptNumber: integer("attempt_number").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    idempotencyKey: text("idempotency_key"),
    authorizedContextJson: jsonb("authorized_context_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    inputRefsJson: jsonb("input_refs_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    provider: text("provider"),
    model: text("model"),
    runtimeVersion: text("runtime_version"),
    isMock: boolean("is_mock").notNull().default(false),
    promptVersion: text("prompt_version"),
    schemaVersion: text("schema_version"),
    warningsJson: jsonb("warnings_json")
      .$type<AiRunWarning[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    rejectedCitationsJson: jsonb("rejected_citations_json")
      .$type<RejectedAiCitation[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ai_runs_workflow_status_created_idx").on(table.workflow, table.status, table.createdAt),
    index("ai_runs_subject_created_idx").on(table.subjectId, table.createdAt),
    index("ai_runs_requested_by_created_idx").on(table.requestedBy, table.createdAt),
  ],
);

export const aiRunCheckpoints = pgTable(
  "ai_run_checkpoints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => aiRuns.id, { onDelete: "cascade" }),
    retryEpoch: integer("retry_epoch").notNull(),
    attemptNumber: integer("attempt_number").notNull(),
    checkpointKey: text("checkpoint_key").notNull(),
    checkpointOrder: integer("checkpoint_order").notNull(),
    frameSchemaVersion: text("frame_schema_version").notNull(),
    stateJson: jsonb("state_json").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ai_run_checkpoints_resume_idx").on(
      table.runId,
      table.retryEpoch,
      table.checkpointOrder,
    ),
  ],
);

export const aiRunEvents = pgTable(
  "ai_run_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => aiRuns.id, { onDelete: "cascade" }),
    retryEpoch: integer("retry_epoch").notNull(),
    attemptNumber: integer("attempt_number").notNull().default(0),
    seq: integer("seq").notNull().default(0),
    eventDedupeKey: text("event_dedupe_key").notNull(),
    event: text("event").notNull(),
    payload: jsonb("payload")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ai_run_events_run_epoch_idx").on(table.runId, table.retryEpoch, table.occurredAt),
  ],
);

export const aiRunSources = pgTable(
  "ai_run_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => aiRuns.id, { onDelete: "cascade" }),
    retryEpoch: integer("retry_epoch").notNull(),
    documentVersionId: uuid("document_version_id").references(() => sourceDocumentVersions.id),
    chunkId: uuid("chunk_id"),
    chunkKey: text("chunk_key").notNull().default(""),
    origin: text("origin").$type<ChunkOrigin>(),
    documentCategory: text("document_category").$type<SourceCategory>(),
    amendmentId: uuid("amendment_id").references(() => instructorAmendments.id),
    location: text("location"),
    chunkContentSha256: text("chunk_content_sha256"),
    pageNumber: integer("page_number"),
    section: text("section"),
    locationKey: text("location_key").notNull().default(""),
    claim: text("claim").notNull(),
    claimHash: text("claim_hash").notNull(),
    verificationScope: text("verification_scope")
      .$type<"identity_and_scope_only" | "retrieved_chunk_membership">()
      .notNull()
      .default("identity_and_scope_only"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ai_run_sources_run_epoch_idx").on(table.runId, table.retryEpoch),
    index("ai_run_sources_doc_version_idx").on(table.documentVersionId),
  ],
);

export const aiRunOutputs = pgTable(
  "ai_run_outputs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => aiRuns.id, { onDelete: "cascade" }),
    retryEpoch: integer("retry_epoch").notNull(),
    outputKey: text("output_key").notNull(),
    outputType: text("output_type").notNull(),
    schemaVersion: text("schema_version").notNull(),
    payloadJson: jsonb("payload_json").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("ai_run_outputs_run_epoch_idx").on(table.runId, table.retryEpoch)],
);

export const backgroundJobs = pgTable("background_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id")
    .notNull()
    .references(() => aiRuns.id, { onDelete: "cascade" }),
  retryEpoch: integer("retry_epoch").notNull(),
  jobType: text("job_type").notNull(),
  payloadJson: jsonb("payload_json")
    .$type<Record<string, unknown>>()
    .notNull()
    .default(sql`'{}'::jsonb`),
  status: text("status")
    .$type<"queued" | "running" | "completed" | "failed">()
    .notNull()
    .default("queued"),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(3),
  dispatchSeq: integer("dispatch_seq").notNull().default(1),
  leaseToken: uuid("lease_token"),
  leaseOwner: text("lease_owner"),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  lastError: text("last_error"),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const jobOutbox = pgTable("job_outbox", {
  id: uuid("id").primaryKey().defaultRandom(),
  backgroundJobId: uuid("background_job_id")
    .notNull()
    .references(() => backgroundJobs.id, { onDelete: "cascade" }),
  runId: uuid("run_id")
    .notNull()
    .references(() => aiRuns.id, { onDelete: "cascade" }),
  retryEpoch: integer("retry_epoch").notNull(),
  dispatchSeq: integer("dispatch_seq").notNull(),
  queueName: text("queue_name").notNull().default("ai-runs"),
  jobName: text("job_name").notNull(),
  bullmqJobId: text("bullmq_job_id").notNull().unique(),
  payloadJson: jsonb("payload_json").$type<Record<string, unknown>>().notNull(),
  status: text("status").$type<"pending" | "published">().notNull().default("pending"),
  publishAttempts: integer("publish_attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sourceIndexManifests = pgTable("source_index_manifests", {
  id: uuid("id").primaryKey().defaultRandom(),
  subjectId: uuid("subject_id")
    .notNull()
    .unique()
    .references(() => subjects.id, { onDelete: "cascade" }),
  activeGeneration: integer("active_generation").notNull().default(0),
  nextGeneration: integer("next_generation").notNull().default(1),
  leasedGeneration: integer("leased_generation"),
  activeFencingToken: bigint("active_fencing_token", { mode: "bigint" })
    .notNull()
    .default(sql`0`),
  indexingLeaseToken: uuid("indexing_lease_token"),
  indexingLeaseOwner: text("indexing_lease_owner"),
  indexingLeaseExpiresAt: timestamp("indexing_lease_expires_at", { withTimezone: true }),
  indexingJobId: uuid("indexing_job_id").references(() => backgroundJobs.id, {
    onDelete: "set null",
  }),
  activatedLeaseToken: uuid("activated_lease_token"),
  activatedLeaseExpiresAt: timestamp("activated_lease_expires_at", { withTimezone: true }),
  embeddingProvider: text("embedding_provider"),
  embeddingModel: text("embedding_model"),
  embeddingModelDigest: text("embedding_model_digest"),
  embeddingDimensions: integer("embedding_dimensions"),
  isMock: boolean("is_mock").notNull().default(false),
  chunkCount: integer("chunk_count").notNull().default(0),
  status: text("status").$type<SourceIndexStatus>().notNull().default("pending"),
  lastError: text("last_error"),
  indexedAt: timestamp("indexed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sourceChunks = pgTable(
  "source_chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    manifestId: uuid("manifest_id")
      .notNull()
      .references(() => sourceIndexManifests.id, { onDelete: "cascade" }),
    indexGeneration: integer("index_generation").notNull(),
    stagingFencingToken: bigint("staging_fencing_token", { mode: "bigint" }).notNull(),
    isActive: boolean("is_active").notNull().default(false),
    subjectId: uuid("subject_id")
      .notNull()
      .references(() => subjects.id, { onDelete: "cascade" }),
    origin: text("origin").$type<ChunkOrigin>().notNull(),
    sourceKind: text("source_kind").$type<ChunkSourceKind>().notNull(),
    documentVersionId: uuid("document_version_id").references(() => sourceDocumentVersions.id),
    documentCategory: text("document_category").$type<SourceCategory>(),
    amendmentId: uuid("amendment_id").references(() => instructorAmendments.id),
    amendmentKind: text("amendment_kind").$type<AmendmentKind>(),
    pinnedCurriculumVersionId: uuid("pinned_curriculum_version_id").references(
      () => curriculumVersions.id,
    ),
    visibility: text("visibility").$type<ContentVisibility>().notNull(),
    chunkIndex: integer("chunk_index").notNull(),
    elementKind: text("element_kind").$type<ChunkElementKind>().notNull(),
    pageNumber: integer("page_number"),
    section: text("section"),
    location: text("location").notNull(),
    content: text("content").notNull(),
    contentSha256: text("content_sha256").notNull(),
    embedding: pgVector("embedding").notNull(),
    embeddingProvider: text("embedding_provider").notNull(),
    embeddingModel: text("embedding_model").notNull(),
    embeddingModelDigest: text("embedding_model_digest"),
    embeddingDimensions: integer("embedding_dimensions").notNull(),
    isMock: boolean("is_mock").notNull().default(false),
    metadataJson: jsonb("metadata_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("source_chunks_manifest_gen_fence_idx").on(
      table.manifestId,
      table.indexGeneration,
      table.stagingFencingToken,
    ),
  ],
);

export const sessionTemplates = pgTable(
  "session_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subjectId: uuid("subject_id")
      .notNull()
      .references(() => subjects.id, { onDelete: "restrict" }),
    curriculumVersionId: uuid("curriculum_version_id")
      .notNull()
      .references(() => curriculumVersions.id, { onDelete: "restrict" }),
    sequenceId: uuid("sequence_id")
      .notNull()
      .references(() => sequences.id, { onDelete: "restrict" }),
    sourceSeanceId: uuid("source_seance_id").references(() => seances.id, {
      onDelete: "restrict",
    }),
    code: text("code").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    plannedMinutes: integer("planned_minutes").notNull(),
    deliveryType: text("delivery_type").$type<SessionDeliveryType>().notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("session_templates_subject_cv_idx").on(table.subjectId, table.curriculumVersionId),
    index("session_templates_sequence_idx").on(table.sequenceId),
  ],
);

export const sessionTemplateVersions = pgTable(
  "session_template_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionTemplateId: uuid("session_template_id")
      .notNull()
      .references(() => sessionTemplates.id, { onDelete: "restrict" }),
    versionNumber: integer("version_number").notNull(),
    status: text("status").$type<SessionTemplateVersionStatus>().notNull().default("draft"),
    creationMode: text("creation_mode").$type<PlanCreationMode>().notNull(),
    parentVersionId: uuid("parent_version_id"),
    supersededById: uuid("superseded_by_id"),
    aiRunId: uuid("ai_run_id").references(() => aiRuns.id, { onDelete: "restrict" }),
    aiRunRetryEpoch: integer("ai_run_retry_epoch"),
    revisionId: uuid("revision_id").notNull().defaultRandom(),
    validatedRevisionId: uuid("validated_revision_id"),
    contentJson: jsonb("content_json").$type<PedagogicalPlanContent>().notNull(),
    validationReportJson: jsonb("validation_report_json")
      .$type<PedagogicalPlanValidationReport>()
      .notNull(),
    hasFormateurEdits: boolean("has_formateur_edits").notNull().default(false),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    approvedBy: uuid("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvalNote: text("approval_note"),
    acknowledgedWarningsJson: jsonb("acknowledged_warnings_json").$type<
      AcknowledgedWarningsEnvelope | null
    >(),
    rejectedBy: uuid("rejected_by").references(() => users.id),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    archivedBy: uuid("archived_by").references(() => users.id),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archiveNote: text("archive_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("session_template_versions_template_status_idx").on(
      table.sessionTemplateId,
      table.status,
      table.versionNumber,
    ),
  ],
);
