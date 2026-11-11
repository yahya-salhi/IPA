import { z } from "zod";

export const SUBJECT_STATUSES = ["active", "archived"] as const;

export const subjectStatusSchema = z.enum(SUBJECT_STATUSES);

export const subjectCreateInputSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9][A-Z0-9_-]*$/i, "code must start with a letter or digit"),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  targetAudience: z.string().trim().min(1).max(300),
  plannedHours: z.number().int().min(1).max(999),
});

export const subjectUpdateInputSchema = subjectCreateInputSchema
  .partial()
  .extend({ status: subjectStatusSchema.optional() });

export const subjectSchema = z.object({
  id: z.uuid(),
  code: z.string().min(2),
  name: z.string().min(1),
  description: z.string().nullable(),
  targetAudience: z.string().min(1),
  plannedHours: z.number().int().min(1),
  status: subjectStatusSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const subjectListResponseSchema = z.object({
  subjects: z.array(subjectSchema),
});

export type SubjectCreateInput = z.infer<typeof subjectCreateInputSchema>;
export type SubjectUpdateInput = z.infer<typeof subjectUpdateInputSchema>;
export type Subject = z.infer<typeof subjectSchema>;
