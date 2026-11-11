import { z } from "zod";

export const subjectCreateInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  targetAudience: z.string().trim().min(1).max(300),
  plannedHours: z.number().int().min(1).max(999),
});

export const subjectUpdateInputSchema = subjectCreateInputSchema.partial();

export const subjectSchema = z.object({
  id: z.uuid(),
  title: z.string().min(1),
  description: z.string().nullable(),
  targetAudience: z.string().min(1),
  plannedHours: z.number().int().min(1),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const subjectListResponseSchema = z.object({
  subjects: z.array(subjectSchema),
});

export type SubjectCreateInput = z.infer<typeof subjectCreateInputSchema>;
export type SubjectUpdateInput = z.infer<typeof subjectUpdateInputSchema>;
export type Subject = z.infer<typeof subjectSchema>;
