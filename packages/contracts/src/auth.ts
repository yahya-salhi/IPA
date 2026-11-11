import { z } from "zod";

export const loginRequestSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1),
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
