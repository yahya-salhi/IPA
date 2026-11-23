import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.url(),
  SESSION_SECRET: z.string().min(32),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(52_428_800),
  STORAGE_ROOT: z.string().min(1).default("storage"),
  // No product default: the centre must choose a page limit (ticket 04 AC19).
  MAX_PAGES: z
    .string()
    .regex(/^[1-9]\d*$/, "doit être un entier positif (ex. 200)")
    .transform(Number)
    .refine((value) => Number.isSafeInteger(value), "doit être un entier positif valide (ex. 200)"),
  AI_ENGINE_URL: z.url().default("http://127.0.0.1:8000"),
  AI_ENGINE_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
});

export type ApiEnv = z.infer<typeof envSchema>;

/**
 * Validates environment configuration at startup (03-code-standards §14):
 * anything missing or malformed fails fast with a clear message — no fallbacks.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): ApiEnv {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration - fix and restart: ${issues}`);
  }
  return parsed.data;
}
