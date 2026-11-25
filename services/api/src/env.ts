import { z } from "zod";

function booleanEnv(defaultValue: boolean) {
  return z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((raw, ctx): boolean => {
      if (raw === undefined || raw === "") {
        return defaultValue;
      }
      if (typeof raw === "boolean") {
        return raw;
      }
      const normalized = raw.trim().toLowerCase();
      if (normalized === "true" || normalized === "1") {
        return true;
      }
      if (normalized === "false" || normalized === "0") {
        return false;
      }
      ctx.addIssue({
        code: "custom",
        message: "doit être un booléen ('true' ou 'false')",
      });
      return z.NEVER;
    });
}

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
  AI_ENGINE_TIMEOUT_MS: z.coerce.number().int().positive().default(180_000),
  // Ticket 06: Redis transport + API-side AI kill switch + bounded worker settings.
  REDIS_URL: z.string().min(1).default("redis://127.0.0.1:6379"),
  AI_ENABLED: booleanEnv(true),
  AI_RUN_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  AI_RUN_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  AI_WORKER_LEASE_MS: z.coerce.number().int().min(1_000).default(60_000),
  AI_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  AI_OUTBOX_POLL_MS: z.coerce.number().int().min(100).default(2_000),
  AI_REAPER_POLL_MS: z.coerce.number().int().min(100).default(5_000),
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
