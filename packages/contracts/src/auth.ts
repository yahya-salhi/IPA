import { z } from "zod";

/** French messages shared by the API boundary and the login form. */
export const loginRequestSchema = z.object({
  username: z
    .string()
    .min(1, "L'identifiant est obligatoire.")
    .max(64, "L'identifiant ne peut pas dépasser 64 caractères."),
  password: z.string().min(1, "Le mot de passe est obligatoire."),
});

export const sessionUserSchema = z.object({
  id: z.uuid(),
  username: z.string().min(1),
  displayName: z.string().min(1),
  roles: z.array(z.string().min(1)).min(1),
});

export const authSessionSchema = z.object({
  user: sessionUserSchema,
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type SessionUser = z.infer<typeof sessionUserSchema>;
export type AuthSession = z.infer<typeof authSessionSchema>;
