import { z } from "zod";

/**
 * Stable error-code vocabulary for the API error envelope (spec §12.1).
 * Extend the union when a new code is introduced — never send an ad-hoc string.
 */
export const ERROR_CODES = [
  "UNAUTHENTICATED",
  "RESOURCE_NOT_ACCESSIBLE",
  "VALIDATION_FAILED",
  "NOT_FOUND",
  "CONFLICT",
  "UPLOAD_TOO_LARGE",
  "PAGE_COUNT_EXCEEDED",
  "AI_DISABLED",
  "AI_PROVIDER_UNAVAILABLE",
  "RUN_NOT_RETRYABLE",
  "CURRICULUM_NOT_APPROVED",
  "SOURCE_INDEX_NOT_READY",
  "SOURCE_NOT_FOUND",
  "EMBEDDING_MODEL_MISMATCH",
  "AUDIT_METADATA_SIZE_EXCEEDED",
  "INTERNAL_ERROR",
] as const;

export const errorCodeSchema = z.enum(ERROR_CODES);

export const errorDetailSchema = z.looseObject({
  field: z.string().min(1),
  message: z.string().min(1),
});

export const errorEnvelopeSchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string().min(1),
    request_id: z.string().min(1),
    details: z.array(errorDetailSchema),
  }),
});

export type ErrorCode = z.infer<typeof errorCodeSchema>;
export type ErrorDetail = z.infer<typeof errorDetailSchema>;
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;
