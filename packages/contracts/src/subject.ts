import { z } from "zod";

export const SUBJECT_STATUSES = ["active", "archived"] as const;

export const subjectStatusSchema = z.enum(SUBJECT_STATUSES);

/**
 * French validation messages live here (single source): the API boundary and
 * the React forms share this schema, so both speak the same French copy.
 */
export const subjectCreateInputSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, "Le code doit contenir au moins 2 caractères.")
    .max(32, "Le code ne peut pas dépasser 32 caractères.")
    .regex(
      /^[A-Z0-9][A-Z0-9_-]*$/i,
      "Le code doit commencer par une lettre ou un chiffre (lettres, chiffres et tirets uniquement).",
    ),
  name: z
    .string()
    .trim()
    .min(1, "Le nom est obligatoire.")
    .max(200, "Le nom ne peut pas dépasser 200 caractères."),
  description: z
    .string()
    .trim()
    .max(2000, "La description ne peut pas dépasser 2000 caractères.")
    .optional(),
  targetAudience: z
    .string()
    .trim()
    .min(1, "Le public cible est obligatoire.")
    .max(300, "Le public cible ne peut pas dépasser 300 caractères."),
  plannedHours: z
    .number()
    .int("La durée prévue doit être un nombre entier d'heures.")
    .min(1, "La durée prévue doit être d'au moins 1 heure.")
    .max(999, "La durée prévue ne peut pas dépasser 999 heures."),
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
export type SubjectStatus = z.infer<typeof subjectStatusSchema>;
export type Subject = z.infer<typeof subjectSchema>;
