import { z } from "zod";

export const SOURCE_CATEGORIES = ["pdm", "guide_pedagogique", "guide_evaluation"] as const;
export const sourceCategorySchema = z.enum(SOURCE_CATEGORIES);
export type SourceCategory = z.infer<typeof sourceCategorySchema>;

export const provenanceReferenceSchema = z.object({
  documentId: z.uuid(),
  documentVersionId: z.uuid(),
  location: z.string().min(1, "La localisation dans le document est obligatoire."),
});
export type ProvenanceReference = z.infer<typeof provenanceReferenceSchema>;

export const sourceDocumentSchema = z.object({
  id: z.uuid(),
  versionId: z.uuid(),
  subjectId: z.uuid(),
  category: sourceCategorySchema,
  originalFilename: z.string().min(1, "Le nom du fichier est obligatoire."),
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i, "L'empreinte SHA-256 est invalide."),
  storageKey: z.string().min(1, "La clé de stockage est obligatoire."),
  versionNumber: z.number().int().positive(),
  parserVersion: z.string().nullable(),
  uploadedBy: z.uuid(),
  uploadedAt: z.iso.datetime(),
});
export type SourceDocument = z.infer<typeof sourceDocumentSchema>;

const referencedTextSchema = z.object({
  value: z.string().min(1, "La valeur extraite est obligatoire."),
  references: z.array(provenanceReferenceSchema),
});
const referencedHoursSchema = z.object({
  value: z.number().nonnegative("La durée ne peut pas être négative."),
  references: z.array(provenanceReferenceSchema),
});
const referencedMinutesSchema = z.object({
  value: z.number().int().nonnegative("La durée ne peut pas être négative."),
  references: z.array(provenanceReferenceSchema),
});
const referencedPositiveHoursSchema = z.object({
  value: z.number().positive("La durée totale officielle doit être strictement positive."),
  references: z.array(provenanceReferenceSchema),
});
export type ReferencedText = z.infer<typeof referencedTextSchema>;
export type ReferencedHours = z.infer<typeof referencedHoursSchema>;
export type ReferencedMinutes = z.infer<typeof referencedMinutesSchema>;
export type ReferencedPositiveHours = z.infer<typeof referencedPositiveHoursSchema>;

export const MODULE_RECONCILIATION_STATUSES = [
  "confirmed",
  "missing_source",
  "conflict",
  "unidentified_number",
  "potential_duplicate",
] as const;
export const moduleReconciliationStatusSchema = z.enum(MODULE_RECONCILIATION_STATUSES);
export type ModuleReconciliationStatus = z.infer<typeof moduleReconciliationStatusSchema>;

export const MODULE_OCCURRENCE_KINDS = [
  "pdm_definition",
  "gp_presentation",
  "gp_planning",
  "ge_analysis",
  "ge_practical_spec",
  "ge_knowledge_spec",
  "generic",
] as const;
export const moduleOccurrenceKindSchema = z.enum(MODULE_OCCURRENCE_KINDS);
export type ModuleOccurrenceKind = z.infer<typeof moduleOccurrenceKindSchema>;

export const moduleOccurrenceSchema = z.object({
  id: z.string().min(1),
  sourceCategory: sourceCategorySchema,
  kind: moduleOccurrenceKindSchema.default("generic"),
  rawModuleNumber: z.string().min(1).optional(),
  normalizedModuleNumber: z.string().min(1).optional(),
  rawTitle: z.string().min(1).optional(),
  competencyStatement: z.string().min(1).optional(),
  plannedHours: z.number().nonnegative().optional(),
  evaluationHours: z.number().nonnegative().optional(),
  reference: provenanceReferenceSchema,
  endLocation: z.string().min(1).optional(),
  assignedModuleNumber: z.string().min(1).optional(),
  ambiguityReason: z.string().min(1).optional(),
});
export type ModuleOccurrence = z.infer<typeof moduleOccurrenceSchema>;

export const moduleProposalSchema = z.object({
  moduleNumber: referencedTextSchema.optional(),
  normalizedModuleNumber: z.string().min(1).optional(),
  code: referencedTextSchema,
  title: referencedTextSchema,
  competencyStatement: referencedTextSchema.optional(),
  plannedHours: referencedHoursSchema.optional(),
  evaluationDurationHours: referencedHoursSchema.optional(),
  objectives: z.array(referencedTextSchema).default([]),
  competencyCodes: z.array(referencedTextSchema).default([]),
  evaluationCriteriaCodes: z.array(referencedTextSchema).default([]),
  sourceCoverage: z.array(sourceCategorySchema).default([]),
  occurrenceIds: z.array(z.string().min(1)).default([]),
  reconciliationStatus: moduleReconciliationStatusSchema.optional(),
});
export type ModuleProposal = z.infer<typeof moduleProposalSchema>;

export const sequenceProposalSchema = z.object({
  code: referencedTextSchema,
  moduleCode: referencedTextSchema,
  title: referencedTextSchema,
  plannedHours: referencedHoursSchema.optional(),
  objectives: z.array(referencedTextSchema),
  competencyCodes: z.array(referencedTextSchema),
  seances: z.array(
    z.object({
      title: referencedTextSchema,
      plannedMinutes: referencedMinutesSchema,
    }),
  ),
});
export type SequenceProposal = z.infer<typeof sequenceProposalSchema>;

export const competencyProposalSchema = z.object({
  code: referencedTextSchema,
  description: referencedTextSchema,
  origin: z.enum(["official", "instructor_defined"]),
  moduleNumber: z.string().min(1).optional(),
});
export const evaluationCriterionProposalSchema = z.object({
  code: referencedTextSchema,
  description: referencedTextSchema,
  moduleNumber: z.string().min(1).optional(),
});

export const extractedConflictSchema = z.object({
  fieldPath: z.string().min(1, "Le champ en conflit est obligatoire."),
  values: z
    .array(
      z.object({
        value: z.string().min(1, "Une valeur en conflit est obligatoire."),
        reference: provenanceReferenceSchema,
      }),
    )
    .min(2, "Un conflit doit présenter au moins deux valeurs contradictoires."),
});

export const curriculumProposalSchema = z.object({
  subjectId: z.uuid(),
  targetModuleNumber: z.string().min(1).optional(),
  modules: z.array(moduleProposalSchema),
  sequences: z.array(sequenceProposalSchema),
  competencies: z.array(competencyProposalSchema),
  evaluationCriteria: z.array(evaluationCriterionProposalSchema),
  conflicts: z.array(extractedConflictSchema),
  unmappedLocations: z.array(z.string()).default([]),
  moduleOccurrences: z.array(moduleOccurrenceSchema).default([]),
  unassignedOccurrences: z.array(moduleOccurrenceSchema).default([]),
  approvedTotalsHours: referencedPositiveHoursSchema.optional(),
});
export type CurriculumProposal = z.infer<typeof curriculumProposalSchema>;
export type ExtractedConflict = z.infer<typeof extractedConflictSchema>;
export type ExtractedConflictValue = ExtractedConflict["values"][number];

export const ISSUE_SEVERITIES = ["blocking", "warning"] as const;
export const issueSeveritySchema = z.enum(ISSUE_SEVERITIES);
export type IssueSeverity = z.infer<typeof issueSeveritySchema>;

export const issueResolutionSchema = z.object({
  decision: z.string().trim().min(1, "La décision de résolution est obligatoire."),
  decidedBy: z.uuid(),
  decidedAt: z.iso.datetime(),
});
export type IssueResolution = z.infer<typeof issueResolutionSchema>;

export const curriculumIssueSchema = z.object({
  id: z.uuid().optional(),
  code: z.string().min(1),
  severity: issueSeveritySchema,
  fieldPath: z.string().min(1),
  message: z.string().min(1),
  references: z.array(provenanceReferenceSchema),
  competingReferences: z.array(provenanceReferenceSchema),
  resolution: issueResolutionSchema.optional(),
});
export type CurriculumIssue = z.infer<typeof curriculumIssueSchema>;

export const curriculumValidationReportSchema = z.object({
  issues: z.array(curriculumIssueSchema),
});
export type CurriculumValidationReport = z.infer<typeof curriculumValidationReportSchema>;

export const curriculumApprovalRequestSchema = z.object({
  note: z.string().trim().max(2000, "La note ne peut pas dépasser 2000 caractères.").optional(),
});
export type CurriculumApprovalRequest = z.infer<typeof curriculumApprovalRequestSchema>;

export const CURRICULUM_VERSION_STATUSES = ["draft", "approved", "superseded"] as const;
export const curriculumVersionStatusSchema = z.enum(CURRICULUM_VERSION_STATUSES);
export type CurriculumVersionStatus = z.infer<typeof curriculumVersionStatusSchema>;

export const curriculumVersionMetadataSchema = z.object({
  subjectId: z.uuid().optional(),
  versionNumber: z.number().int().positive(),
  status: curriculumVersionStatusSchema,
  staleRevision: z.boolean(),
  supersedesVersionId: z.uuid().nullable().optional(),
  approvedBy: z.uuid().nullable(),
  approvedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime().optional(),
});
export type CurriculumVersionMetadata = z.infer<typeof curriculumVersionMetadataSchema>;

export const curriculumVersionSummarySchema = curriculumVersionMetadataSchema.extend({
  id: z.uuid(),
  subjectId: z.uuid(),
});
export type CurriculumVersionSummaryDto = z.infer<typeof curriculumVersionSummarySchema>;

export const curriculumVersionListResponseSchema = z.object({
  versions: z.array(curriculumVersionSummarySchema),
});

export const sourceDocumentListResponseSchema = z.object({
  documents: z.array(sourceDocumentSchema),
});

export const SOURCE_EXTRACTION_STATUSES = ["pending", "extracted", "flagged", "failed"] as const;
export const sourceExtractionStatusSchema = z.enum(SOURCE_EXTRACTION_STATUSES);
export type SourceExtractionStatus = z.infer<typeof sourceExtractionStatusSchema>;

export const sourceDocumentVersionSchema = z.object({
  id: z.uuid(),
  documentId: z.uuid(),
  subjectId: z.uuid(),
  category: sourceCategorySchema,
  versionNumber: z.number().int().positive(),
  originalFilename: z.string().min(1).nullable(),
  mimeType: z.string().min(1).nullable(),
  sizeBytes: z.number().int().positive().nullable(),
  sha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/i, "L'empreinte SHA-256 est invalide.")
    .nullable(),
  parserVersion: z.string().nullable(),
  extractionStatus: sourceExtractionStatusSchema,
  extractedAt: z.iso.datetime().nullable(),
  uploadedBy: z.uuid().nullable(),
  uploadedAt: z.iso.datetime(),
  isCurrent: z.boolean(),
});
export type SourceDocumentVersionDto = z.infer<typeof sourceDocumentVersionSchema>;

export const sourceDocumentVersionHistoryResponseSchema = z.object({
  documentId: z.uuid(),
  subjectId: z.uuid(),
  category: sourceCategorySchema,
  currentVersionId: z.uuid().nullable(),
  versions: z.array(sourceDocumentVersionSchema),
});
export type SourceDocumentVersionHistoryResponse = z.infer<
  typeof sourceDocumentVersionHistoryResponseSchema
>;

export const DIFF_CHANGE_KINDS = ["added", "removed", "modified", "unchanged"] as const;
export const diffChangeKindSchema = z.enum(DIFF_CHANGE_KINDS);
export type DiffChangeKind = z.infer<typeof diffChangeKindSchema>;

export const fieldDiffSchema = z.object({
  field: z.string().min(1),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
});
export type FieldDiff = z.infer<typeof fieldDiffSchema>;

export const structuralDiffItemSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  parentKey: z.string().min(1).nullable(),
  changeKind: diffChangeKindSchema,
  changedFields: z.array(fieldDiffSchema),
});
export type StructuralDiffItem = z.infer<typeof structuralDiffItemSchema>;

export const sourceVersionDiffSnapshotSchema = z.object({
  versionId: z.uuid(),
  versionNumber: z.number().int().positive(),
  originalFilename: z.string().nullable(),
  sha256: z.string().nullable(),
});
export type SourceVersionDiffSnapshot = z.infer<typeof sourceVersionDiffSnapshotSchema>;

export const sourceVersionDiffItemSchema = z.object({
  documentId: z.uuid(),
  category: sourceCategorySchema,
  changeKind: diffChangeKindSchema,
  fromVersion: sourceVersionDiffSnapshotSchema.nullable(),
  toVersion: sourceVersionDiffSnapshotSchema.nullable(),
});
export type SourceVersionDiffItem = z.infer<typeof sourceVersionDiffItemSchema>;

export const curriculumVersionDiffSchema = z.object({
  officialTotalHours: z.object({
    changeKind: diffChangeKindSchema,
    before: z.number().nullable(),
    after: z.number().nullable(),
  }),
  modules: z.array(structuralDiffItemSchema),
  sequences: z.array(structuralDiffItemSchema),
  seances: z.array(structuralDiffItemSchema),
  competencies: z.array(structuralDiffItemSchema),
  evaluationCriteria: z.array(structuralDiffItemSchema),
  sourceVersions: z.array(sourceVersionDiffItemSchema),
  summary: z.object({
    addedCount: z.number().int().nonnegative(),
    removedCount: z.number().int().nonnegative(),
    modifiedCount: z.number().int().nonnegative(),
    unchangedCount: z.number().int().nonnegative(),
  }),
});
export type CurriculumVersionDiff = z.infer<typeof curriculumVersionDiffSchema>;

export const curriculumCompareResponseSchema = z.object({
  subjectId: z.uuid(),
  fromVersion: curriculumVersionSummarySchema,
  toVersion: curriculumVersionSummarySchema,
  diff: curriculumVersionDiffSchema,
});
export type CurriculumCompareResponse = z.infer<typeof curriculumCompareResponseSchema>;

/** Real Ticket 05 & Ticket 08 re-review targets; Tickets 09–12 add their own targets when built. */
export const RE_REVIEW_TARGET_TYPES = [
  "module",
  "sequence",
  "seance",
  "amendment",
  "session_template",
] as const;
export const reReviewTargetTypeSchema = z.enum(RE_REVIEW_TARGET_TYPES);
export type ReReviewTargetType = z.infer<typeof reReviewTargetTypeSchema>;

export const RE_REVIEW_FLAG_STATUSES = ["pending_re_review", "resolved"] as const;
export const reReviewFlagStatusSchema = z.enum(RE_REVIEW_FLAG_STATUSES);
export type ReReviewFlagStatus = z.infer<typeof reReviewFlagStatusSchema>;

export const RE_REVIEW_RESOLUTION_TRIGGERS = [
  "structural_acknowledged",
  "compatibility_confirmed",
  "superseded_by_amendment",
  "template_re_review_acknowledged",
] as const;
export const reReviewResolutionTriggerSchema = z.enum(RE_REVIEW_RESOLUTION_TRIGGERS);
export type ReReviewResolutionTrigger = z.infer<typeof reReviewResolutionTriggerSchema>;

export const curriculumReReviewFlagSchema = z
  .object({
    id: z.uuid(),
    subjectId: z.uuid(),
    fromVersionId: z.uuid(),
    fromVersionNumber: z.number().int().positive(),
    toVersionId: z.uuid(),
    toVersionNumber: z.number().int().positive(),
    scopePolicy: z.literal("future_sessions_only"),
    targetType: reReviewTargetTypeSchema,
    targetId: z.uuid().nullable(),
    sessionTemplateId: z.uuid().nullable().optional(),
    targetKey: z.string().min(1),
    changeSummary: z.string().min(1),
    diffDetails: z.record(z.string(), z.unknown()),
    status: reReviewFlagStatusSchema,
    resolutionTrigger: reReviewResolutionTriggerSchema.nullable(),
    resolutionRefId: z.uuid().nullable(),
    resolvedBy: z.uuid().nullable(),
    resolvedAt: z.iso.datetime().nullable(),
    resolutionNote: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .superRefine((value, ctx) => {
    const templateId = value.sessionTemplateId ?? null;
    if (value.targetType === "session_template") {
      if (value.targetId !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["targetId"],
          message: "targetId doit être null pour targetType = 'session_template'.",
        });
      }
      if (templateId === null) {
        ctx.addIssue({
          code: "custom",
          path: ["sessionTemplateId"],
          message: "sessionTemplateId est obligatoire pour targetType = 'session_template'.",
        });
      }
    } else if (value.targetType === "amendment") {
      if (value.targetId === null) {
        ctx.addIssue({
          code: "custom",
          path: ["targetId"],
          message: "targetId est obligatoire pour targetType = 'amendment'.",
        });
      }
      if (templateId !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["sessionTemplateId"],
          message: "sessionTemplateId doit être null pour targetType = 'amendment'.",
        });
      }
    } else {
      if (value.targetId !== null || templateId !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["targetId"],
          message: "targetId et sessionTemplateId doivent être null pour une cible structurelle.",
        });
      }
    }
  });
export type CurriculumReReviewFlagDto = z.infer<typeof curriculumReReviewFlagSchema>;

export const reReviewFlagListResponseSchema = z.object({
  flags: z.array(curriculumReReviewFlagSchema),
});
export type ReReviewFlagListResponse = z.infer<typeof reReviewFlagListResponseSchema>;

export const resolveReReviewFlagRequestSchema = z.strictObject({
  resolutionNote: z
    .string()
    .trim()
    .min(1, "Une justification de révision est obligatoire.")
    .max(2000, "La justification ne peut pas dépasser 2 000 caractères."),
});
export type ResolveReReviewFlagRequest = z.infer<typeof resolveReReviewFlagRequestSchema>;

export const resolveReReviewFlagResponseSchema = z.object({
  flag: curriculumReReviewFlagSchema,
});
export type ResolveReReviewFlagResponse = z.infer<typeof resolveReReviewFlagResponseSchema>;

export const appliedCorrectionSchema = z.object({
  fieldPath: z.string().min(1),
  value: z.union([z.string(), z.number()]),
  decidedBy: z.uuid(),
  decidedAt: z.iso.datetime(),
});
export type AppliedCorrection = z.infer<typeof appliedCorrectionSchema>;

export const extractionResponseSchema = z.object({
  versionId: z.uuid(),
  proposal: curriculumProposalSchema,
  issues: z.array(curriculumIssueSchema),
  version: curriculumVersionMetadataSchema.optional(),
  appliedCorrections: z.array(appliedCorrectionSchema).optional(),
});
export type ExtractionResponse = z.infer<typeof extractionResponseSchema>;

export const curriculumApprovalResponseSchema = z.object({
  versionId: z.uuid(),
  status: z.literal("approved"),
  approvedBy: z.uuid(),
  approvedAt: z.iso.datetime(),
});

export const curriculumCorrectionSchema = z.object({
  fieldPath: z.string().min(1),
  value: z.union([z.string(), z.number()]),
});
export type CurriculumCorrection = z.infer<typeof curriculumCorrectionSchema>;

export const issueResolutionRequestSchema = z.object({
  decision: z.string().trim().min(1, "La décision de résolution est obligatoire."),
});

export const issueResolutionResponseSchema = z.object({
  issueId: z.uuid(),
  decision: z.string().min(1),
});

/** French issue copy lives here so the API and the Studio show the same wording. */
export const CURRICULUM_ISSUE_MESSAGES = {
  missing_reference:
    "Cette valeur extraite n'a aucune référence de source et ne peut pas être approuvée.",
  unresolved_conflict: "Des sources contradictoires donnent des valeurs différentes pour ce champ.",
  module_hours_mismatch:
    "La somme des durées des séquences ne correspond pas à la durée prévue du module.",
  total_hours_mismatch:
    "La somme des durées des modules ne correspond pas au total officiel approuvé.",
  subject_hours_discrepancy:
    "La durée totale officielle extraite diffère de la durée prévue saisie sur la matière.",
  sequence_outside_module: "Cette séquence ne rattache à aucun module connu.",
  duplicate_competency_code: "Ce code de compétence apparaît plusieurs fois.",
  untraceable_competency_code:
    "Ce code de compétence n'est rattaché à aucune source et n'est pas identifié comme défini par le formateur.",
  instructor_defined_code:
    "Ce code est défini par le formateur : il n'est pas une exigence officielle.",
  unmapped_content: "Ce contenu source n'a pas pu être rattaché à la structure du programme.",
  missing_source_category: "Une catégorie de document officiel obligatoire est absente du dossier.",
  missing_module_source:
    "Ce module n'a pas été retrouvé dans l'ensemble des documents officiels téléversés.",
  unidentified_module_number:
    "Un contenu de module a été extrait sans numéro de module officiel identifiable : attribuez un numéro documenté sans modifier la source.",
  duplicate_module_occurrence:
    "Plusieurs sections potentiellement distinctes portent le même numéro de module dans un même document : vérifiez l'ambiguïté avant approbation.",
  module_title_collision:
    "Un même intitulé de module apparaît sous des numéros de module différents : vérifiez l'identité des modules avant approbation.",
  target_module_not_found:
    "Le numéro de module configuré sur la matière n'a été trouvé dans aucun document officiel déposé.",
  empty_page: "Cette page est vide : fournir un document texte.",
  empty_or_scanned_page: "Cette page est vide ou scannée : fournir un document texte.",
  malformed_page: "Cette page est illisible et doit être vérifiée.",
} as const;
export type CurriculumIssueCode = keyof typeof CURRICULUM_ISSUE_MESSAGES;
