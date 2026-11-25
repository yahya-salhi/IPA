import { z } from "zod";
import { curriculumVersionStatusSchema } from "./curriculum.js";

/** Core Spec4 §3.5 invariant: instructor enrichment is always classified instructor_defined. */
export const AMENDMENT_ORIGIN = "instructor_defined" as const;
export const amendmentOriginSchema = z.literal(AMENDMENT_ORIGIN);
export type AmendmentOrigin = z.infer<typeof amendmentOriginSchema>;

/** Strictly the four Spec4 §3.5 / D-12 lifecycle states (never a 5th superseded state). */
export const AMENDMENT_LIFECYCLE_STATUSES = ["draft", "in_review", "approved", "rejected"] as const;
export const amendmentLifecycleStatusSchema = z.enum(AMENDMENT_LIFECYCLE_STATUSES);
export type AmendmentLifecycleStatus = z.infer<typeof amendmentLifecycleStatusSchema>;

export const AMENDMENT_KINDS = [
  "addition",
  "sequencing_adaptation",
  "example",
  "contextual_constraint",
  "competency",
  "practical_activity",
  "resource",
] as const;
export const amendmentKindSchema = z.enum(AMENDMENT_KINDS);
export type AmendmentKind = z.infer<typeof amendmentKindSchema>;

export const AMENDMENT_VISIBILITIES = ["formateur", "apprenant"] as const;
export const amendmentVisibilitySchema = z.enum(AMENDMENT_VISIBILITIES);
export type AmendmentVisibility = z.infer<typeof amendmentVisibilitySchema>;

export const AMENDMENT_SCOPE_TYPES = ["module", "sequence", "seance"] as const;
export const amendmentScopeTypeSchema = z.enum(AMENDMENT_SCOPE_TYPES);
export type AmendmentScopeType = z.infer<typeof amendmentScopeTypeSchema>;

export const AMENDMENT_ELIGIBILITIES = ["usable", "confirmation_required", "not_eligible"] as const;
export const amendmentEligibilitySchema = z.enum(AMENDMENT_ELIGIBILITIES);
export type AmendmentEligibility = z.infer<typeof amendmentEligibilitySchema>;

/**
 * Canonical structural reference to a module, sequence, or séance in the pinned
 * curriculum version. Uses stable curriculum keys rather than draft DB row UUIDs,
 * with an optional sessionTemplateId hook reserved for Ticket 08.
 */
export const affectedSessionRefSchema = z
  .object({
    scopeType: amendmentScopeTypeSchema,
    moduleCode: z.string().trim().min(1, "Le code du module est obligatoire.").max(100),
    normalizedModuleNumber: z.string().trim().min(1).max(60).optional(),
    sequenceCode: z.string().trim().min(1).max(100).optional(),
    seanceSortOrder: z.number().int().nonnegative().optional(),
    seanceTitle: z.string().trim().min(1).max(300).optional(),
    sessionTemplateId: z.uuid().optional(),
    label: z.string().trim().min(1, "Le libellé de la cible est obligatoire.").max(300),
  })
  .superRefine((value, ctx) => {
    if ((value.scopeType === "sequence" || value.scopeType === "seance") && !value.sequenceCode) {
      ctx.addIssue({
        code: "custom",
        path: ["sequenceCode"],
        message: "Le code de la séquence est obligatoire pour cette portée.",
      });
    }
    if (value.scopeType === "seance" && !value.seanceTitle) {
      ctx.addIssue({
        code: "custom",
        path: ["seanceTitle"],
        message: "L'intitulé de la séance est obligatoire pour une portée de type séance.",
      });
    }
  });
export type AffectedSessionRef = z.infer<typeof affectedSessionRefSchema>;

export const amendmentCompatibilityRecordSchema = z.object({
  id: z.uuid(),
  amendmentId: z.uuid(),
  curriculumVersionId: z.uuid(),
  curriculumVersionNumber: z.number().int().positive(),
  confirmedBy: z.uuid(),
  confirmedAt: z.iso.datetime(),
  note: z.string().nullable(),
  revokedBy: z.uuid().nullable(),
  revokedAt: z.iso.datetime().nullable(),
  revocationReason: z.string().nullable(),
  isActive: z.boolean(),
});
export type AmendmentCompatibilityRecord = z.infer<typeof amendmentCompatibilityRecordSchema>;

export const instructorAmendmentDtoSchema = z.object({
  id: z.uuid(),
  subjectId: z.uuid(),
  amendmentGroupId: z.uuid(),
  versionNumber: z.number().int().positive(),
  pinnedCurriculumVersionId: z.uuid(),
  pinnedCurriculumVersionNumber: z.number().int().positive(),
  pinnedCurriculumVersionStatus: curriculumVersionStatusSchema,
  origin: amendmentOriginSchema,
  kind: amendmentKindSchema,
  visibility: amendmentVisibilitySchema,
  title: z.string().min(1),
  content: z.string().min(1),
  reason: z.string().min(1),
  affectedSessions: z.array(affectedSessionRefSchema).min(1),
  lifecycleStatus: amendmentLifecycleStatusSchema,
  authorId: z.uuid(),
  reviewedBy: z.uuid().nullable(),
  reviewedAt: z.iso.datetime().nullable(),
  reviewNote: z.string().nullable(),
  supersededById: z.uuid().nullable(),
  isCurrentApproved: z.boolean(),
  canApprove: z.boolean(),
  eligibility: amendmentEligibilitySchema,
  enrichmentCompatibilityConfirmed: z.boolean(),
  confirmedVersions: z.array(amendmentCompatibilityRecordSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type InstructorAmendmentDto = z.infer<typeof instructorAmendmentDtoSchema>;

const amendmentTitleSchema = z
  .string()
  .trim()
  .min(3, "Le titre doit contenir au moins 3 caractères.")
  .max(200, "Le titre ne peut pas dépasser 200 caractères.");

const amendmentContentSchema = z
  .string()
  .trim()
  .min(5, "Le contenu pédagogique est obligatoire (au moins 5 caractères).")
  .max(10000, "Le contenu pédagogique ne peut pas dépasser 10 000 caractères.");

const amendmentReasonSchema = z
  .string()
  .trim()
  .min(3, "La justification de l'amendement est obligatoire.")
  .max(2000, "La justification ne peut pas dépasser 2 000 caractères.");

const affectedSessionsArraySchema = z
  .array(affectedSessionRefSchema)
  .min(1, "Sélectionnez au moins un module, une séquence ou une séance concernée.")
  .max(50, "Un amendement ne peut pas cibler plus de 50 éléments.");

export const amendmentCreateRequestSchema = z.strictObject({
  pinnedCurriculumVersionId: z.uuid("La version de curriculum épinglée est obligatoire."),
  kind: amendmentKindSchema,
  visibility: amendmentVisibilitySchema.default("formateur"),
  title: amendmentTitleSchema,
  content: amendmentContentSchema,
  reason: amendmentReasonSchema,
  affectedSessions: affectedSessionsArraySchema,
});
export type AmendmentCreateRequest = z.infer<typeof amendmentCreateRequestSchema>;

/**
 * Draft-only in-place edit schema. Intentionally omits pinnedCurriculumVersionId
 * and uses strictObject so silent repinning is rejected at the API boundary.
 */
export const amendmentUpdateDraftRequestSchema = z
  .strictObject({
    kind: amendmentKindSchema.optional(),
    visibility: amendmentVisibilitySchema.optional(),
    title: amendmentTitleSchema.optional(),
    content: amendmentContentSchema.optional(),
    reason: amendmentReasonSchema.optional(),
    affectedSessions: affectedSessionsArraySchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Aucun champ à modifier n'a été fourni.",
  });
export type AmendmentUpdateDraftRequest = z.infer<typeof amendmentUpdateDraftRequestSchema>;

/**
 * Creates vN+1 as a new draft from a reviewed (approved/rejected) amendment version.
 * Requires an explicit non-superseded pinnedCurriculumVersionId — never silently repinned.
 */
export const amendmentNewVersionRequestSchema = z.strictObject({
  pinnedCurriculumVersionId: z.uuid(
    "La version de curriculum épinglée pour cette nouvelle révision est obligatoire.",
  ),
  kind: amendmentKindSchema.optional(),
  visibility: amendmentVisibilitySchema.optional(),
  title: amendmentTitleSchema.optional(),
  content: amendmentContentSchema.optional(),
  reason: amendmentReasonSchema.optional(),
  affectedSessions: affectedSessionsArraySchema.optional(),
});
export type AmendmentNewVersionRequest = z.infer<typeof amendmentNewVersionRequestSchema>;

export const amendmentApproveRequestSchema = z.strictObject({
  reviewNote: z
    .string()
    .trim()
    .max(2000, "La note de validation ne peut pas dépasser 2 000 caractères.")
    .optional(),
});
export type AmendmentApproveRequest = z.infer<typeof amendmentApproveRequestSchema>;

export const amendmentRejectRequestSchema = z.strictObject({
  reviewNote: z
    .string()
    .trim()
    .min(1, "Un motif de rejet est obligatoire.")
    .max(2000, "Le motif de rejet ne peut pas dépasser 2 000 caractères."),
});
export type AmendmentRejectRequest = z.infer<typeof amendmentRejectRequestSchema>;

export const amendmentConfirmCompatibilityRequestSchema = z.strictObject({
  curriculumVersionId: z.uuid("La version officielle cible est obligatoire."),
  note: z
    .string()
    .trim()
    .max(2000, "La note de compatibilité ne peut pas dépasser 2 000 caractères.")
    .optional(),
});
export type AmendmentConfirmCompatibilityRequest = z.infer<
  typeof amendmentConfirmCompatibilityRequestSchema
>;

export const amendmentRevokeCompatibilityRequestSchema = z.strictObject({
  revocationReason: z
    .string()
    .trim()
    .min(1, "Un motif de révocation de compatibilité est obligatoire.")
    .max(2000, "Le motif de révocation ne peut pas dépasser 2 000 caractères."),
});
export type AmendmentRevokeCompatibilityRequest = z.infer<
  typeof amendmentRevokeCompatibilityRequestSchema
>;

export const amendmentListResponseSchema = z.object({
  targetCurriculumVersionId: z.uuid().nullable(),
  amendments: z.array(instructorAmendmentDtoSchema),
});
export type AmendmentListResponse = z.infer<typeof amendmentListResponseSchema>;

export const amendmentResponseSchema = z.object({
  amendment: instructorAmendmentDtoSchema,
});
export type AmendmentResponse = z.infer<typeof amendmentResponseSchema>;

export const amendmentCompatibilityResponseSchema = z.object({
  compatibility: amendmentCompatibilityRecordSchema,
  amendment: instructorAmendmentDtoSchema,
});
export type AmendmentCompatibilityResponse = z.infer<typeof amendmentCompatibilityResponseSchema>;
